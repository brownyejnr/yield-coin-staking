/**
 * deploy.ts — Deployment script for YieldCoin + YieldVault on OPNet
 *
 * Usage:
 *   npx ts-node scripts/deploy.ts --network regtest
 *   npx ts-node scripts/deploy.ts --network testnet
 *   npx ts-node scripts/deploy.ts --network mainnet
 *
 * Prerequisites:
 *   1. OP_WALLET extension installed and funded
 *   2. Contracts compiled: npm run build
 *   3. Set MNEMONIC or PRIVATE_KEY in .env (backend only)
 */

import { JSONRpcProvider, TransactionFactory, Wallet } from 'opnet';
import * as fs from 'fs';
import * as path from 'path';

const NETWORKS: Record<string, string> = {
    regtest: 'http://localhost:9001',
    testnet: 'https://testnet.opnet.org',
    mainnet: 'https://mainnet.opnet.org',
};

async function deploy(): Promise<void> {
    const networkArg = process.argv.find((a) => a.startsWith('--network='))?.split('=')[1] ?? 'regtest';
    const rpcUrl = NETWORKS[networkArg];

    if (!rpcUrl) {
        console.error(`Unknown network: ${networkArg}`);
        process.exit(1);
    }

    console.log(`\n🚀 Deploying to ${networkArg} (${rpcUrl})\n`);

    const provider = new JSONRpcProvider({ url: rpcUrl, network: networkArg as 'regtest' | 'testnet' | 'mainnet' });

    // ── Load WASM bytecodes ────────────────────────────────────────────────────
    const tokenWasm = fs.readFileSync(path.join(__dirname, '../dist/token.wasm'));
    const vaultWasm = fs.readFileSync(path.join(__dirname, '../dist/vault.wasm'));

    console.log('📦 Token bytecode:', tokenWasm.length, 'bytes');
    console.log('📦 Vault bytecode:', vaultWasm.length, 'bytes');

    // ── In frontend/wallet context: use OP_WALLET ────────────────────────────
    // The wallet handles signing; signer=null for frontend
    const factory = new TransactionFactory({ provider });

    // Step 1: Deploy YieldCoin (OP_20 Token)
    console.log('\n[1/3] Deploying YieldCoin (YIELD)...');
    const tokenDeploy = await factory.deployContract({
        bytecode: tokenWasm,
        signer: null,        // wallet signs in browser
        mldsaSigner: null,
    });
    const tokenAddress = tokenDeploy.contractAddress;
    console.log(`✅ YieldCoin deployed at: ${tokenAddress}`);

    // Step 2: Deploy YieldVault
    console.log('\n[2/3] Deploying YieldVault...');
    const vaultDeploy = await factory.deployContract({
        bytecode: vaultWasm,
        signer: null,
        mldsaSigner: null,
    });
    const vaultAddress = vaultDeploy.contractAddress;
    console.log(`✅ YieldVault deployed at: ${vaultAddress}`);

    // Step 3: Register token in vault
    console.log('\n[3/3] Registering YIELD token in vault...');
    // (Call setYieldToken via wallet interaction in the frontend)

    console.log(`
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
✨ DEPLOYMENT COMPLETE

  Network   : ${networkArg}
  YIELD Token: ${tokenAddress}
  YieldVault : ${vaultAddress}

  Next steps:
  1. Copy these addresses into frontend/src/config.ts
  2. Call vault.setYieldToken(tokenAddress) as owner
  3. Mint some YIELD to your wallet for testing
  4. Run: cd frontend && npm run dev
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
`);
}

deploy().catch(console.error);
