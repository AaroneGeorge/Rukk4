import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { erc20Abi, keccak256, parseAbi, parseEventLogs, parseUnits, stringToBytes, zeroHash, type Address } from 'viem';
import { useWriteContract } from 'wagmi';
import { dnsEncode, rukkaAbi } from '@sdk/index';
import { DESK_URL, MINT_AMOUNT } from '../config';
import { publicClient } from '../chain/clients';
import { WithWallet } from '../chain/wallet';
import { useRukka, useTender, type Token } from '../chain/hooks';
import { Cheque } from '../components/Cheque';
import { ContractRead } from '../components/ContractRead';
import { checkName, NameField } from '../components/NameField';
import { ErrorNote, Loading, Tx } from '../components/ui';
import { useWallet, WalletButton } from '../components/Wallet';
import { money, short } from '../lib/format';
import { useTxRunner } from '../lib/tx';

const mintAbi = parseAbi(['function mint(address to, uint256 amount)']);
const STALE_CHOICES = [7, 30, 90, 365];

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

function payableFromOf(iso: string): bigint {
  if (iso === todayIso()) return BigInt(Math.floor(Date.now() / 1000) - 60);
  return BigInt(Math.floor(new Date(`${iso}T00:00:00`).getTime() / 1000));
}

function useWalletToken(token: Token | undefined, owner: Address | undefined, spender: Address | undefined) {
  return useQuery({
    queryKey: ['walletToken', token?.address, owner, spender],
    enabled: !!token && !!owner && !!spender,
    queryFn: async () => {
      const [balance, allowance, mintable] = await Promise.all([
        publicClient.readContract({ address: token!.address, abi: erc20Abi, functionName: 'balanceOf', args: [owner!] }),
        publicClient.readContract({ address: token!.address, abi: erc20Abi, functionName: 'allowance', args: [owner!, spender!] }),
        publicClient
          .simulateContract({ account: owner!, address: token!.address, abi: mintAbi, functionName: 'mint', args: [owner!, MINT_AMOUNT] })
          .then(() => true)
          .catch(() => false),
      ]);
      return { balance, allowance, mintable };
    },
    refetchInterval: 15_000,
  });
}

type DeskReply = { ok: boolean; status: number; body: Record<string, unknown> | null; text: string };

async function askDesk(name: string): Promise<DeskReply> {
  const r = await fetch(`${DESK_URL}/desk`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name }),
    signal: AbortSignal.timeout(90_000),
  });
  const text = await r.text();
  let body: Record<string, unknown> | null = null;
  try {
    body = JSON.parse(text) as Record<string, unknown>;
  } catch {
    body = null;
  }
  return { ok: r.ok, status: r.status, body, text };
}

export function Write() {
  return (
    <WithWallet>
      <WriteBody />
    </WithWallet>
  );
}

function WriteBody() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const rukka = useRukka();
  const tender = useTender();
  const wallet = useWallet();
  const { writeContractAsync } = useWriteContract();
  const tx = useTxRunner();

  const [typed, setTyped] = useState('');
  const [amountText, setAmountText] = useState('1');
  const [dateIso, setDateIso] = useState(todayIso());
  const [staleDays, setStaleDays] = useState(30);
  const [memo, setMemo] = useState('');
  const [desk, setDesk] = useState<{ busy: boolean; reply?: DeskReply; error?: string }>({ busy: false });

  const check = checkName(useDebounced(typed, 350));
  const name = check.kind === 'ok' ? check.name : null;
  const token = tender.data?.[0];
  const decimals = token?.decimals ?? 6;

  const amount = useMemo(() => {
    try {
      return /^\d+(\.\d{0,6})?$/.test(amountText.trim()) ? parseUnits(amountText.trim(), decimals) : 0n;
    } catch {
      return 0n;
    }
  }, [amountText, decimals]);

  const payableFrom = payableFromOf(dateIso);
  const staleAfter = payableFrom + BigInt(staleDays) * 86_400n;
  const memoHash = memo.trim() ? keccak256(stringToBytes(memo.trim())) : zeroHash;

  const holdings = useWalletToken(token, wallet.address, rukka.data?.address);
  const needMint = holdings.data && holdings.data.balance < amount;
  const needApprove = holdings.data && holdings.data.allowance < amount;
  const canWrite = !!name && amount > 0n && !!token && !!rukka.data;

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['walletToken'] });

  const mint = () =>
    tx.run('Mint test USDC', () => writeContractAsync({ address: token!.address, abi: mintAbi, functionName: 'mint', args: [wallet.address!, MINT_AMOUNT] }), refresh);

  const approve = () =>
    tx.run('Approve', () => writeContractAsync({ address: token!.address, abi: erc20Abi, functionName: 'approve', args: [rukka.data!.address, amount] }), refresh);

  const write = () =>
    tx.run(
      'Write cheque',
      async () => {
        const { request } = await publicClient.simulateContract({
          account: wallet.address!,
          address: rukka.data!.address,
          abi: rukkaAbi,
          functionName: 'write',
          args: [dnsEncode(name!), token!.address, amount, payableFrom, staleAfter, memoHash],
        });
        return writeContractAsync(request as never);
      },
      async (receipt) => {
        const [log] = parseEventLogs({ abi: rukkaAbi, eventName: 'ChequeWritten', logs: receipt.logs });
        await queryClient.invalidateQueries({ queryKey: ['cheques'] });
        if (log) navigate(`/cheque/${log.args.id}`);
      },
    );

  const runDesk = async () => {
    setDesk({ busy: true });
    try {
      const reply = await askDesk(name!);
      setDesk({ busy: false, reply });
      if (reply.ok) void queryClient.invalidateQueries({ queryKey: ['cheques'] });
    } catch (e) {
      setDesk({ busy: false, error: (e as Error).name === 'TimeoutError' ? 'No answer within 90 seconds. Try again in a minute.' : (e as Error).message });
    }
  };

  const deskId = desk.reply?.body?.chequeId ?? desk.reply?.body?.id;
  const deskTx = (desk.reply?.body?.tx ?? desk.reply?.body?.hash) as `0x${string}` | undefined;

  return (
    <>
      <p className="kicker">Write a cheque</p>
      <h1>Pay a name</h1>
      <p className="lede">
        Type any Sepolia ENS name. Before you sign anything, the panel shows what the contract itself will read for that name when the cheque is
        cashed.
      </p>


      {rukka.isError && <ErrorNote title="The chequebook could not be found, so nothing can be written yet." error={rukka.error} />}

      <form
        className="write-grid section"
        onSubmit={(e) => {
          e.preventDefault();
          if (canWrite && wallet.ready && !needMint && !needApprove) void write();
        }}
      >
        <div className="w-name">
          <NameField value={typed} onChange={setTyped} check={checkName(typed)} />
        </div>
        <div className="w-read">
          {name && rukka.data ? (
            <ContractRead name={name} chequeToken={token?.address} amount={amount} />
          ) : (
            <div className="panel">
              <h2>What the contract reads</h2>
              <p className="muted">Type a name to see its resolver, where it pays today, which accounts may cash, and the coin the contract will pick.</p>
            </div>
          )}
        </div>
        <div className="w-rest">
          <div className="grid-2" style={{ gap: 18 }}>
            <div className="field">
              <label htmlFor="amount">Amount ({token?.symbol ?? 'test USDC'})</label>
              <input id="amount" className="input num" inputMode="decimal" value={amountText} onChange={(e) => setAmountText(e.target.value)} />
              {amountText && amount === 0n && <span className="hint st stopped">Enter an amount above zero, up to six decimals.</span>}
            </div>
            <div className="field">
              <label htmlFor="date">Payable from</label>
              <input id="date" className="input num" type="date" min={todayIso()} value={dateIso} onChange={(e) => setDateIso(e.target.value || todayIso())} />
              <span className="hint">You can stop it until this date.</span>
            </div>
            <div className="field">
              <label htmlFor="stale">Stale after</label>
              <select id="stale" className="input num" value={staleDays} onChange={(e) => setStaleDays(Number(e.target.value))}>
                {STALE_CHOICES.map((d) => (
                  <option key={d} value={d}>
                    {d} days
                  </option>
                ))}
              </select>
              <span className="hint">After that you can take the money back.</span>
            </div>
            <div className="field">
              <label htmlFor="memo">Memo (only its hash goes on-chain)</label>
              <input id="memo" className="input" value={memo} onChange={(e) => setMemo(e.target.value)} placeholder="for the answer of 6 Dec" />
            </div>
          </div>

          <div className="panel">
            <h2>Sign it</h2>
            {!wallet.isConnected && (
              <>
                <p>Write from your own wallet on Sepolia (you can mint test USDC here), or have our desk write one for you.</p>
                <div className="btn-row">
                  <WalletButton />
                  <button type="button" className="btn ghost" disabled={!name || desk.busy} onClick={() => void runDesk()}>
                    {desk.busy ? 'The desk is writing…' : 'Ask the desk'}
                  </button>
                </div>
                <p className="hint" style={{ marginTop: 8 }}>
                  The desk is a demo tap: one 1 USDC cheque per name per day, from <span className="num">cashier</span>’s float, within its on-chain caps.
                </p>
              </>
            )}
            {wallet.isConnected && !wallet.onSepolia && <WalletButton />}
            {wallet.ready && (
              <>
                {holdings.isPending && <Loading>Reading your test USDC</Loading>}
                {holdings.data && (
                  <p className="hint">
                    Wallet <span className="num">{short(wallet.address!)}</span> holds <span className="num">{money(holdings.data.balance, decimals)}</span>{' '}
                    {token?.symbol}; the chequebook may draw <span className="num">{money(holdings.data.allowance, decimals)}</span>.
                  </p>
                )}
                <div className="btn-row">
                  {needMint && holdings.data?.mintable && (
                    <button type="button" className="btn ghost" disabled={!!tx.busy} onClick={() => void mint()}>
                      1. Mint {money(MINT_AMOUNT, decimals)} test USDC
                    </button>
                  )}
                  {needApprove && (
                    <button type="button" className="btn ghost" disabled={!!tx.busy || !!needMint || amount === 0n} onClick={() => void approve()}>
                      {needMint ? '2.' : '1.'} Approve {money(amount, decimals)}
                    </button>
                  )}
                  <button type="submit" className="btn" disabled={!canWrite || !!tx.busy || !!needMint || !!needApprove}>
                    {tx.busy === 'Write cheque' ? 'Writing…' : 'Write the cheque'}
                  </button>
                </div>
                {needMint && holdings.data && !holdings.data.mintable && (
                  <p className="hint st stopped">This wallet does not hold enough {token?.symbol}, and the token cannot be minted here.</p>
                )}
                {tx.busy && <Loading>{tx.busy}: confirm in your wallet</Loading>}
              </>
            )}
            {tx.refusal && (
              <div className="note bad" role="alert">
                <p>
                  <strong>Refused before sending: {tx.refusal.name}.</strong> {tx.refusal.plain}
                </p>
              </div>
            )}
            {desk.error && <ErrorNote title="The desk could not be reached." error={desk.error} />}
            {desk.reply && !desk.reply.ok && (
              <ErrorNote title={desk.reply.status === 429 ? 'The desk already wrote to this name today.' : `The desk said no (${desk.reply.status}).`}>
                <p className="muted">{String(desk.reply.body?.error ?? desk.reply.body?.message ?? desk.reply.text).slice(0, 300)}</p>
              </ErrorNote>
            )}
            {desk.reply?.ok && (
              <div className="note good" role="status">
                <p>
                  The desk wrote cheque{' '}
                  {deskId !== undefined ? (
                    <Link to={`/cheque/${String(deskId)}`}>No. {String(deskId)}</Link>
                  ) : (
                    'for you'
                  )}
                  {deskTx && (
                    <>
                      {' '}
                      in <Tx hash={deskTx} />
                    </>
                  )}
                  .
                </p>
              </div>
            )}
          </div>
        </div>
      </form>

      <section className="section" aria-label="Preview of the cheque">
        <p className="kicker">The cheque you are writing</p>
        <Cheque
          face={{
            payeeName: name ?? '',
            amount,
            symbol: token?.symbol ?? 'USDC',
            decimals,
            payableFrom,
            staleAfter,
            memoHash,
            drawer: wallet.address ? short(wallet.address) : 'you',
            chequebook: rukka.data?.address,
          }}
        />
      </section>
    </>
  );
}
