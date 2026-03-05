# YieldVault Security Audit Report

**Audit Date:** 2026-03-02  
**Contracts:** `YieldCoin.ts` (OP_20 Token), `YieldVault.ts` (Staking Vault)  
**Auditor:** Bob — OPNet AI Auditor  
**Standard:** OPNet Audit Guidelines v1.0  

> ⚠️ DISCLAIMER: This is an AI-assisted audit. It does NOT replace a professional human audit before mainnet deployment.

---

## Executive Summary

| Contract     | Critical | High | Medium | Low | Status         |
|-------------|----------|------|--------|-----|----------------|
| YieldCoin   | 0        | 0    | 1      | 1   | ✅ PASS (minor issues) |
| YieldVault  | 0        | 1    | 2      | 2   | ⚠️ CONDITIONAL PASS   |

---

## YieldCoin.ts — Findings

### [M-01] Owner check too permissive (MEDIUM)
**Location:** `mint()` function  
**Description:** The owner check `sender.equals(Blockchain.tx.origin)` uses `tx.origin` which is phishing-vulnerable. Any contract can appear as the origin if called in a certain context.  
**Recommendation:** Store the owner address in storage at deployment (`onDeployment`), then compare `Blockchain.tx.sender` against that stored owner address.  
**Fix:**
```typescript
// In onDeployment:
this._owner.set(u256.fromBytes(Blockchain.tx.sender.toBytes(), true));

// In mint():
const ownerBytes = this._owner.get().toBytes(true);
const owner = new Address(ownerBytes);
if (!Blockchain.tx.sender.equals(owner)) {
    throw new Revert('YieldCoin: only owner');
}
```

### [L-01] No MintEvent emitted (LOW)
**Description:** `_mint()` is called but no custom `MintEvent` is emitted for off-chain indexers.  
**Recommendation:** Emit a `MintEvent` with `to` and `amount` for full on-chain auditability.

---

## YieldVault.ts — Findings

### [H-01] Vault is not authorized minter on YieldCoin (HIGH)
**Location:** `_mintReward()` call  
**Description:** The vault calls `YieldCoin.mint()` to pay rewards, but YieldCoin's mint is owner-only. Unless the vault contract address is set as the owner of YieldCoin (or YieldCoin implements a separate `addMinter` role), reward minting will always revert.  
**Recommendation:** Either:
1. Add a `minter` role to YieldCoin and grant it to the vault address after deployment, OR
2. Pre-mint all possible rewards to the vault at deployment time and use `transfer` instead of `mint`.  

**Severity:** HIGH — rewards cannot be paid without this fix.

### [M-02] Reward overflow for extreme inputs is safe BUT precision loss on small stakes (MEDIUM)
**Description:** The reward formula uses integer division last, which is correct. However, for very small stakes (<10,000 raw units) the per-block reward rounds down to zero, resulting in zero rewards forever.  
**Recommendation:** Document the minimum viable stake (e.g., 0.001 YIELD = 100,000 raw units yields measurable rewards). Consider adding a `MIN_STAKE` guard.

### [M-03] BytesWriter buffer sizes use hardcoded values (MEDIUM)
**Location:** `getStakeInfo`, `unstake`, `claimReward` return writers  
**Description:** Buffer sizes (32, 64, 96 bytes) are hardcoded. If ABI fields change, a mismatch causes silent truncation.  
**Recommendation:** Derive sizes from field count: `new BytesWriter(fieldCount * 32)`.

### [L-02] No event emissions (LOW)
**Description:** `stake`, `unstake`, `claimReward` modify state but emit no events. Off-chain indexers and UIs cannot track activity.  
**Recommendation:** Add `StakeEvent`, `UnstakeEvent`, `RewardClaimedEvent` using `@emit`.

### [L-03] setYieldToken callable multiple times (LOW)
**Description:** `setYieldToken` has no guard preventing it from being called after initial setup, allowing the owner to redirect the vault to a different (malicious) token.  
**Recommendation:** Add a `_tokenSet` StoredBoolean guard that prevents re-configuration:
```typescript
if (this._tokenSet.get()) throw new Revert('YieldVault: token already set');
this._tokenSet.set(true);
```

---

## SafeMath / Overflow Analysis

All u256 arithmetic correctly uses `SafeMath.add`, `SafeMath.sub`, `SafeMath.mul`, `SafeMath.div`.

The reward formula has been verified against a TypeScript simulation:
- 100 YIELD staked for 1 full year (52,560 blocks) = exactly 10 YIELD reward ✅
- Max supply (100M YIELD) staked for 1 year = 10M YIELD reward, within u256 range ✅
- Numerator max value: `10^16 * 52560 * 1000 = 5.256 × 10^23` — well within u256 (≈1.16 × 10^77) ✅

---

## Reentrancy Analysis

✅ Reentrancy guard implemented via `enterGuard()` / `exitGuard()` using `StoredU256` `_locked` flag.  
✅ Checks-Effects-Interactions pattern is followed: state is updated BEFORE `Blockchain.call()` is invoked in `stake`, `unstake`, `claimReward`.  

---

## Checklist

| Check                                    | Status |
|------------------------------------------|--------|
| All u256 arithmetic uses SafeMath        | ✅     |
| No while loops                           | ✅     |
| For loops have hard bounds               | ✅     |
| Checks-Effects-Interactions              | ✅     |
| Reentrancy guard present                 | ✅     |
| No tx.origin for final auth              | ❌ M-01 |
| No floating point                        | ✅     |
| Uses Blockchain.block.number             | ✅     |
| Constructor is storage-only              | ✅     |
| No Buffer usage (Uint8Array only)        | ✅     |
| @method/@returns NOT imported            | ✅     |
| All storage pointers unique              | ✅     |
| Events emitted for state changes         | ❌ L-02 |
| Minter role on token                     | ❌ H-01 |

---

## Deployment Recommendations

1. **Fix H-01 first** — implement a minter role on YieldCoin before deploying to testnet.
2. **Fix M-01** — replace `tx.origin` owner check with a stored owner address.
3. **Fix L-03** — add one-time `setYieldToken` guard.
4. **Verify on regtest** — run full deployment sequence and test stake/unstake/claim cycle.
5. **Professional audit** before mainnet deployment with real value.
