#!/usr/bin/env bash
# Deploys Rukka to Sepolia, verifies it on Sourcify (and Etherscan when ETHERSCAN_API_KEY is set),
# and writes deployments/11155111.json. The key comes from DEPLOYER_KEY in the environment.
set -euo pipefail
cd "$(dirname "$0")/.."

RPC="${SEPOLIA_RPC_URL:-https://ethereum-sepolia-rpc.publicnode.com}"
: "${DEPLOYER_KEY:?set DEPLOYER_KEY}"

forge script script/Deploy.s.sol:Deploy --rpc-url "$RPC" --private-key "$DEPLOYER_KEY" --broadcast --slow

run=broadcast/Deploy.s.sol/11155111/run-latest.json
read -r address tx block < <(python3 - "$run" <<'PY'
import json, sys
run = json.load(open(sys.argv[1]))
tx = next(t for t in run["transactions"] if t["transactionType"] == "CREATE" and t["contractName"] == "Rukka")
receipt = next(r for r in run["receipts"] if r["transactionHash"] == tx["hash"])
print(tx["contractAddress"], tx["hash"], int(receipt["blockNumber"], 16))
PY
)

args=$(cast abi-encode "constructor(address,address[])" \
  0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe \
  "[0x240b0316Df57887DBBE58b586508b19e633a14aa,0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238]")

python3 - "$address" "$tx" "$block" "$args" <<'PY'
import json, subprocess, sys
address, tx, block, args = sys.argv[1:]
commit = subprocess.run(["git", "rev-parse", "HEAD"], capture_output=True, text=True).stdout.strip()
out = {
    "chainId": 11155111,
    "Rukka": address,
    "txHash": tx,
    "block": int(block),
    "constructorArgs": args,
    "universalResolver": "0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe",
    "tender": ["0x240b0316Df57887DBBE58b586508b19e633a14aa", "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238"],
    "compiler": "solc 0.8.28, optimizer 200 runs, evm cancun",
    "sourceCommit": commit,
}
with open("deployments/11155111.json", "w") as f:
    json.dump(out, f, indent=2)
    f.write("\n")
print(json.dumps(out, indent=2))
PY

forge verify-contract "$address" src/Rukka.sol:Rukka --chain sepolia --verifier sourcify \
  --constructor-args "$args" --watch || echo "Sourcify verification failed; retry with the same command"
if [ -n "${ETHERSCAN_API_KEY:-}" ]; then
  forge verify-contract "$address" src/Rukka.sol:Rukka --chain sepolia --verifier etherscan \
    --etherscan-api-key "$ETHERSCAN_API_KEY" --constructor-args "$args" --watch \
    || echo "Etherscan still pending or failed: forge verify-check <GUID> --chain sepolia"
fi
