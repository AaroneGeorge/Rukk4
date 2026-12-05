SHELL := /bin/bash
export PATH := $(HOME)/.foundry/bin:$(HOME)/.bun/bin:$(PATH)

PUBLIC_RPC ?= https://ethereum-sepolia-rpc.publicnode.com
SEPOLIA_RPC_URL ?= $(PUBLIC_RPC)
export SEPOLIA_RPC_URL

# A key comes from the environment, or else from the server's secret store. It is never echoed.
key = $${$(1):-$$(sudo -n lechu-secret show rukka $(1) 2>/dev/null)}

.PHONY: verify verify-deps test test-fork attack attack-live demo-seed deploy ens site agents

verify: verify-deps
	cd verify && node verify.mjs

verify-deps:
	cd verify && npm ci --silent --no-audit --no-fund

test:
	cd contracts && forge test --no-match-path 'test/fork/*'
	bun test ./sdk ./agents

test-fork:
	cd contracts && forge test --match-path 'test/fork/*' --fork-url $(PUBLIC_RPC)

attack: verify-deps
	cd contracts && forge test --match-path 'test/attacks/*' -vv
	cd verify && node verify.mjs --attacks

attack-live:
	@ATTACKER_KEY=$(call key,ATTACKER_KEY) PAYEE_AGENT_KEY=$(call key,PAYEE_AGENT_KEY) \
	 PAYEE_OWNER_KEY=$(call key,PAYEE_OWNER_KEY) SCOUT_3_KEY=$(call key,SCOUT_3_KEY) \
	 OWNER_KEY=$(call key,OWNER_KEY) bun attacks/run-live.ts

demo-seed:
	@OWNER_KEY=$(call key,OWNER_KEY) PAYEE_AGENT_KEY=$(call key,PAYEE_AGENT_KEY) \
	 PAYEE_OWNER_KEY=$(call key,PAYEE_OWNER_KEY) ATTACKER_KEY=$(call key,ATTACKER_KEY) bun attacks/seed.ts

deploy:
	@cd contracts && PRIVATE_KEY=$(call key,OWNER_KEY) \
	 forge script script/Deploy.s.sol --rpc-url $(SEPOLIA_RPC_URL) --broadcast --verify --verifier sourcify

ens:
	bun ens/setup.ts

site:
	cd site && bun run build
	@cd site && CLOUDFLARE_API_TOKEN=$${CLOUDFLARE_API_TOKEN:-$$(sudo -n lechu-secret show cloudflare API_TOKEN 2>/dev/null)} \
	 bunx wrangler pages deploy dist --project-name rukka

agents:
	lechu-hosting deploy rukka-agents
