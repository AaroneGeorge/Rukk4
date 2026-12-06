SHELL := /bin/bash
export PATH := $(HOME)/.foundry/bin:$(HOME)/.bun/bin:$(PATH)

PUBLIC_RPC ?= https://ethereum-sepolia-rpc.publicnode.com
SEPOLIA_RPC_URL ?= $(PUBLIC_RPC)
export SEPOLIA_RPC_URL

# A key comes from the environment, or else from the server's secret store. It is never echoed.
key = $${$(1):-$$(sudo -n lechu-secret show rukka $(1) 2>/dev/null)}

.PHONY: verify verify-deps test test-fork attack attack-live demo-seed proofs deploy ens site site-mirror agents

verify: verify-deps
	cd verify && node verify.mjs

verify-deps:
	cd verify && npm ci --silent --no-audit --no-fund

test: verify-deps
	cd contracts && forge test --no-match-path 'test/fork/*'
	bun test ./sdk ./agents
	cd verify && node --test

test-fork:
	cd contracts && forge test --match-path 'test/fork/*' --fork-url $(PUBLIC_RPC)

attack: verify-deps
	cd contracts && forge test --match-path 'test/attacks/*' -vv
	cd verify && node verify.mjs --attacks

proofs:
	bun attacks/claims.ts
	bun attacks/readme.ts

# Maintainer-only targets below: they need our keys (environment or the server's secret store) and our hosting tools.

attack-live:
	bun attacks/run-live.ts

demo-seed:
	bun attacks/seed.ts

deploy:
	@DEPLOYER_KEY=$(call key,DEPLOYER_KEY) ETHERSCAN_API_KEY=$(call key,ETHERSCAN_API_KEY) contracts/script/deploy.sh

ens:
	cd ens && bun install && bun setup.ts

site:
	@cd site && bun run build && \
	 CLOUDFLARE_API_TOKEN=$${CLOUDFLARE_API_TOKEN:-$$(sudo -n lechu-secret show cloudflare API_TOKEN 2>/dev/null)} \
	 CLOUDFLARE_ACCOUNT_ID=$${CLOUDFLARE_ACCOUNT_ID:-$$(sudo -n lechu-secret show cloudflare ACCOUNT_ID 2>/dev/null)} \
	 bun x wrangler@3 pages deploy dist --project-name rukka --branch main

site-mirror:
	site/deploy-mirror.sh

agents:
	lechu-hosting deploy rukka-agents
