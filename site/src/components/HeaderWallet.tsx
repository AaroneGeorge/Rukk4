import { WithWallet } from '../chain/wallet';
import { WalletButton } from './Wallet';

export default function HeaderWallet() {
  return (
    <WithWallet>
      <WalletButton compact />
    </WithWallet>
  );
}
