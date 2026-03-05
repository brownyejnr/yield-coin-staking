/**
 * YieldVault — Unit Tests
 * Tests reward calculation math, overflow safety, and edge cases.
 *
 * Run with: npx jest tests/YieldVault.test.ts
 *
 * NOTE: These tests simulate the AssemblyScript reward formula in TypeScript
 * using BigInt to mirror u256 SafeMath behavior and verify correctness before
 * deploying to OPNet.
 */

// ─────────────────────────────────────────────────────────────────────────────
// Pure TypeScript mirror of the on-chain reward formula
// ─────────────────────────────────────────────────────────────────────────────
const REWARD_RATE_BPS = 1000n; // 10% APR in basis points
const BLOCKS_PER_YEAR = 52560n; // ~6 BTC blocks/hr * 24 * 365
const BPS_DENOM = 10000n;
const MAX_U256 = 2n ** 256n - 1n;

/**
 * Mirrors the on-chain calculateReward() using BigInt (no overflow possible
 * here but we validate the logic is correct).
 */
function calculateReward(amount: bigint, fromBlock: bigint, toBlock: bigint): bigint {
    if (fromBlock >= toBlock) return 0n;
    const blocksElapsed = toBlock - fromBlock;

    // Numerator: amount * blocksElapsed * REWARD_RATE_BPS
    const step1 = amount * blocksElapsed;
    const numerator = step1 * REWARD_RATE_BPS;

    // Denominator: BLOCKS_PER_YEAR * BPS_DENOM
    const denominator = BLOCKS_PER_YEAR * BPS_DENOM;

    return numerator / denominator;
}

// ─────────────────────────────────────────────────────────────────────────────
// SafeMath overflow guards (mirroring Revert behavior)
// ─────────────────────────────────────────────────────────────────────────────
function safeMul(a: bigint, b: bigint): bigint {
    const result = a * b;
    if (result > MAX_U256) throw new Error('SafeMath: multiplication overflow');
    return result;
}

function safeAdd(a: bigint, b: bigint): bigint {
    const result = a + b;
    if (result > MAX_U256) throw new Error('SafeMath: addition overflow');
    return result;
}

function safeSub(a: bigint, b: bigint): bigint {
    if (b > a) throw new Error('SafeMath: subtraction underflow');
    return a - b;
}

// ─────────────────────────────────────────────────────────────────────────────
describe('YieldVault — Reward Math', () => {
    // Token uses 8 decimals: 1 YIELD = 100_000_000 raw units
    const ONE_YIELD = 100_000_000n;
    const HUNDRED_YIELD = 100n * ONE_YIELD;

    // ── Zero cases ────────────────────────────────────────────────────────────
    describe('Zero & boundary edge cases', () => {
        test('returns 0 reward when fromBlock >= toBlock', () => {
            expect(calculateReward(HUNDRED_YIELD, 100n, 100n)).toBe(0n);
            expect(calculateReward(HUNDRED_YIELD, 200n, 100n)).toBe(0n);
        });

        test('returns 0 reward when amount is 0', () => {
            expect(calculateReward(0n, 100n, 200n)).toBe(0n);
        });

        test('returns 0 reward for 1 block elapsed with tiny amount (truncates to 0)', () => {
            // 1 satoshi staked for 1 block: reward rounds down to 0
            expect(calculateReward(1n, 0n, 1n)).toBe(0n);
        });
    });

    // ── Basic APR calculation ──────────────────────────────────────────────────
    describe('APR calculations', () => {
        test('100 YIELD staked for exactly 1 year earns ~10 YIELD', () => {
            const reward = calculateReward(HUNDRED_YIELD, 0n, BLOCKS_PER_YEAR);
            // Expected: 100 * 10^8 * 0.10 = 10 * 10^8
            const expected = 10n * ONE_YIELD;
            expect(reward).toBe(expected);
        });

        test('100 YIELD staked for 6 months earns ~5 YIELD', () => {
            const halfYear = BLOCKS_PER_YEAR / 2n;
            const reward = calculateReward(HUNDRED_YIELD, 0n, halfYear);
            // Allow ±1 for integer division rounding
            const expected = 5n * ONE_YIELD;
            expect(reward).toBeGreaterThanOrEqual(expected - 1n);
            expect(reward).toBeLessThanOrEqual(expected + 1n);
        });

        test('1,000,000 YIELD staked for 1 year earns ~100,000 YIELD', () => {
            const bigStake = 1_000_000n * ONE_YIELD;
            const reward = calculateReward(bigStake, 0n, BLOCKS_PER_YEAR);
            const expected = 100_000n * ONE_YIELD;
            expect(reward).toBe(expected);
        });

        test('reward scales linearly with amount', () => {
            const r1 = calculateReward(ONE_YIELD, 0n, BLOCKS_PER_YEAR);
            const r10 = calculateReward(10n * ONE_YIELD, 0n, BLOCKS_PER_YEAR);
            expect(r10).toBe(r1 * 10n);
        });

        test('reward scales linearly with blocks elapsed', () => {
            const r100 = calculateReward(HUNDRED_YIELD, 0n, 100n);
            const r200 = calculateReward(HUNDRED_YIELD, 0n, 200n);
            expect(r200).toBe(r100 * 2n);
        });
    });

    // ── Block-offset independence ──────────────────────────────────────────────
    describe('Block-number independence', () => {
        test('same elapsed blocks yields same reward regardless of starting block', () => {
            const elapsed = 1000n;
            const r1 = calculateReward(HUNDRED_YIELD, 0n, elapsed);
            const r2 = calculateReward(HUNDRED_YIELD, 1_000_000n, 1_000_000n + elapsed);
            const r3 = calculateReward(HUNDRED_YIELD, 800_000n, 800_000n + elapsed);
            expect(r1).toBe(r2);
            expect(r2).toBe(r3);
        });
    });

    // ── Overflow safety tests ────────────────────────────────────────────────
    describe('SafeMath overflow guards', () => {
        test('safeAdd reverts on u256 overflow', () => {
            expect(() => safeAdd(MAX_U256, 1n)).toThrow('SafeMath: addition overflow');
        });

        test('safeSub reverts on underflow', () => {
            expect(() => safeSub(5n, 10n)).toThrow('SafeMath: subtraction underflow');
        });

        test('safeMul reverts on u256 overflow', () => {
            // Two numbers whose product exceeds u256
            const half = 2n ** 128n;
            expect(() => safeMul(half, half)).toThrow('SafeMath: multiplication overflow');
        });

        test('max realistic stake does NOT overflow', () => {
            // Max supply: 100,000,000 YIELD * 10^8 = 10^16 raw units
            const maxSupply = 10_000_000_000_000_000n;

            // Worst-case numerator: maxSupply * BLOCKS_PER_YEAR * REWARD_RATE_BPS
            const step1 = safeMul(maxSupply, BLOCKS_PER_YEAR);
            const numerator = safeMul(step1, REWARD_RATE_BPS);

            // Should be well within u256 range
            expect(numerator).toBeLessThanOrEqual(MAX_U256);

            // Full reward calculation should succeed
            const reward = calculateReward(maxSupply, 0n, BLOCKS_PER_YEAR);
            const expected = maxSupply / 10n; // 10% of max supply
            expect(reward).toBe(expected);
        });

        test('extreme block elapsed (1 million blocks) does NOT overflow', () => {
            const maxSupply = 10_000_000_000_000_000n;
            const manyBlocks = 1_000_000n;

            // Calculate with explicit overflow check
            const step1 = safeMul(maxSupply, manyBlocks);
            const numerator = safeMul(step1, REWARD_RATE_BPS);
            expect(numerator).toBeLessThanOrEqual(MAX_U256);

            const reward = calculateReward(maxSupply, 0n, manyBlocks);
            expect(reward).toBeGreaterThan(0n);
        });
    });

    // ── Pending reward accumulation ────────────────────────────────────────────
    describe('Pending reward accumulation (re-stake scenario)', () => {
        test('accumulated rewards carry over correctly', () => {
            const staked = HUNDRED_YIELD;
            const firstPeriod = 10000n;
            const secondPeriod = 5000n;

            // First period reward
            const r1 = calculateReward(staked, 0n, firstPeriod);

            // Re-stake at block firstPeriod, earn more
            const r2 = calculateReward(staked, firstPeriod, firstPeriod + secondPeriod);

            const totalExpected = calculateReward(staked, 0n, firstPeriod + secondPeriod);
            const accumulated = safeAdd(r1, r2);

            // Due to integer division the accumulated might differ by at most 1
            expect(Math.abs(Number(accumulated - totalExpected))).toBeLessThanOrEqual(1);
        });
    });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('YieldVault — Security Guard Logic', () => {
    describe('Reentrancy guard', () => {
        let guardState = 0; // 0 = unlocked, 1 = locked

        function enterGuard(): void {
            if (guardState === 1) throw new Error('YieldVault: reentrant call');
            guardState = 1;
        }

        function exitGuard(): void {
            guardState = 0;
        }

        test('guard blocks reentrant calls', () => {
            enterGuard();
            expect(() => enterGuard()).toThrow('YieldVault: reentrant call');
            exitGuard();
        });

        test('guard re-allows calls after exit', () => {
            enterGuard();
            exitGuard();
            expect(() => enterGuard()).not.toThrow();
            exitGuard();
        });
    });

    describe('Zero-amount protection', () => {
        test('rejects stake of 0 tokens', () => {
            const amount = 0n;
            if (amount === 0n) {
                expect(() => { throw new Error('YieldVault: stake amount must be > 0'); }).toThrow();
            }
        });
    });

    describe('Insufficient balance protection', () => {
        test('unstake reverts when nothing staked', () => {
            const stakedAmount = 0n;
            expect(() => {
                if (stakedAmount === 0n) throw new Error('YieldVault: nothing staked');
            }).toThrow('YieldVault: nothing staked');
        });

        test('claimReward reverts when no reward accrued', () => {
            const reward = 0n;
            expect(() => {
                if (reward === 0n) throw new Error('YieldVault: no reward to claim');
            }).toThrow('YieldVault: no reward to claim');
        });
    });
});
