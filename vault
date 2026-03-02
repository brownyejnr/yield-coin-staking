# ⚡ YieldVault — Bitcoin L1 DeFi Staking

> **OP_20 token staking vault on Bitcoin Layer 1, powered by [OPNet](https://opnet.org)**

## Architecture

```
yield-coin-staking/
├── contracts/
│   ├── token/
│   │   ├── YieldCoin.ts      # OP_20 token: YIELD (100M supply, 8 decimals)
│   │   └── index.ts          # Contract entry point
│   └── staking/
│       ├── YieldVault.ts     # Staking vault: stake/unstake/claimReward
│       └── index.ts          # Contract entry point
├── tests/
│   └── YieldVault.test.ts    # Unit tests: reward math + overflow safety
├── scripts/
│   └── deploy.ts             # Deployment script
├── frontend/
│   └── index.html            # Web UI (single-file, no build step)
├── AUDIT_REPORT.md           # Security audit findings & fixes
└── README.md                 # This file
```

---

## How It Works

### Token: YieldCoin (YIELD)
- **Standard:** OP_20 (OPNet's ERC-20 equivalent for Bitcoin L1)
- **Name:** Yield Coin | **Symbol:** YIELD
- **Max Supply:** 100,000,000 YIELD
- **Decimals:** 8 (matching Bitcoin's satoshi precision)
- **Minting:** Role-based — owner grants minter role to the vault

### Vault: YieldVault
| Function | Description |
|----------|-------------|
| `stake(amount)` | Lock YIELD tokens, begin accruing rewards |
| `unstake()` | Withdraw all staked tokens + pending rewards |
| `claimReward()` | Harvest accrued rewards without unstaking |
| `getStakeInfo(addr)` | View staked amount, since-block, pending reward |
| `setYieldToken(addr)` | Owner-only: register YIELD token (one-time) |

### Reward Formula
```
reward = stakedAmount × blocksElapsed × RATE_BPS / (BLOCKS_PER_YEAR × 10,000)

Where:
  RATE_BPS      = 1,000  → 10% APR
  BLOCKS_PER_YEAR = 52,560  → ~6 Bitcoin blocks/hr × 24 × 365
```

All arithmetic uses `SafeMath` (no raw +/-/× operators) — overflow-proof.

---

## Getting Started

### Prerequisites
```bash
# Node.js 18+
node --version

# Install OPNet CLI globally
npm install -g @btc-vision/opnet-cli

# Install OP_WALLET Chrome extension
# https://chromewebstore.google.com/detail/op-wallet/...
```

### Install & Test
```bash
git clone https://github.com/YOUR_USERNAME/yield-coin-staking
cd yield-coin-staking
npm install

# Run unit tests (TypeScript mirror of on-chain reward math)
npm test
```

### Build Contracts
```bash
# Compiles AssemblyScript → WASM
npm run build:token   # → dist/token.wasm
npm run build:vault   # → dist/vault.wasm
```

---

## Deployment

### Step 1: Get Regtest Bitcoin
1. Open OP_WALLET extension
2. Switch network to **Regtest**
3. Request test BTC from the faucet in the wallet UI

### Step 2: Deploy Contracts

**Option A — Using the deploy script (backend/CLI):**
```bash
# Set your mnemonic in .env
echo "MNEMONIC=word1 word2 ... word12" > .env

# Deploy to regtest
npx ts-node scripts/deploy.ts --network=regtest

# Deploy to testnet
npx ts-node scripts/deploy.ts --network=testnet
```

**Option B — Using OPNet Web App (recommended for frontend):**
1. Go to [https://app.opnet.org](https://app.opnet.org)
2. Connect OP_WALLET
3. Deploy → Upload `dist/token.wasm` → Deploy YieldCoin
4. Note the deployed address (e.g. `bc1p...token`)
5. Deploy → Upload `dist/vault.wasm` → Deploy YieldVault
6. Note the vault address (e.g. `bc1p...vault`)

### Step 3: Initialize the Vault
After deployment, two transactions are required:

```typescript
// 1. Grant vault minting rights on the token
await yieldCoin.addMinter(vaultAddress);

// 2. Register token in vault (one-time, owner-only)
await yieldVault.setYieldToken(tokenAddress);

// 3. Mint some YIELD to your wallet for testing
await yieldCoin.mint(yourWalletAddress, 1_000_000_00000000n); // 1M YIELD
```

### Step 4: Launch the Frontend
```bash
# No build step needed — pure HTML/JS
cd frontend
npx serve .
# Opens at http://localhost:3000
```

**Or deploy to GitHub Pages:**
```bash
# 1. Create repo on GitHub
# 2. Push code
git init && git add . && git commit -m "YieldVault DeFi App"
git remote add origin https://github.com/YOUR_USERNAME/yield-coin-staking
git push -u origin main

# 3. In GitHub Settings → Pages → Deploy from branch: main / docs
# OR copy frontend/index.html to docs/index.html
cp frontend/index.html docs/index.html
git add docs && git commit -m "Add frontend to GitHub Pages"
git push

# Live URL: https://YOUR_USERNAME.github.io/yield-coin-staking/
```

**Or deploy to Vercel (1-click):**
```bash
npm i -g vercel
cd frontend
vercel --prod
# Live URL: https://yield-vault.vercel.app
```

---

## Security

See [AUDIT_REPORT.md](./AUDIT_REPORT.md) for full findings.

**Key security features:**
- ✅ **SafeMath everywhere** — no raw u256 arithmetic
- ✅ **Checks-Effects-Interactions** — state updated before external calls
- ✅ **Reentrancy guard** — `_locked` flag blocks recursive calls
- ✅ **Stored owner** — deployer stored in contract storage (no `tx.origin` auth)
- ✅ **Role-based minting** — only vault can mint reward tokens
- ✅ **One-time token config** — `setYieldToken` callable only once
- ✅ **Block-number based time** — immune to timestamp manipulation

---

## License

MIT
