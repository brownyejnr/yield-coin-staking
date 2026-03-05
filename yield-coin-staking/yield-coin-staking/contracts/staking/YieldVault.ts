import { u256 } from '@btc-vision/as-bignum/assembly';
import {
    Address,
    AddressMemoryMap,
    Blockchain,
    BytesWriter,
    Calldata,
    OP_NET,
    Revert,
    SafeMath,
    Selector,
    StoredU256,
    StoredU64,
    encodeSelector,
} from '@btc-vision/btc-runtime/runtime';

/**
 * YieldVault — Staking contract for YIELD tokens.
 *
 * Reward formula (linear, per-block):
 *   reward = stakedAmount * blocksElapsed * REWARD_RATE_BPS / 10_000 / BLOCKS_PER_YEAR
 *
 * Where:
 *   REWARD_RATE_BPS = 1000  → 10% APR
 *   BLOCKS_PER_YEAR = 52560 → ~6 BTC blocks/hr * 24 * 365
 *
 * Security notes:
 *  - All u256 arithmetic uses SafeMath (no overflow)
 *  - Checks-Effects-Interactions: state updates before external calls
 *  - Reentrancy guard via `_locked` flag
 *  - Block-number-based time (not medianTimestamp)
 */
export class YieldVault extends OP_NET {
    // ── Selectors ────────────────────────────────────────────────────────────
    private readonly stakeSelector: Selector = encodeSelector('stake(uint256)');
    private readonly unstakeSelector: Selector = encodeSelector('unstake()');
    private readonly claimRewardSelector: Selector = encodeSelector('claimReward()');
    private readonly getStakeInfoSelector: Selector = encodeSelector('getStakeInfo(address)');
    private readonly setYieldTokenSelector: Selector = encodeSelector('setYieldToken(address)');

    // ── Storage pointers ─────────────────────────────────────────────────────
    private readonly yieldTokenAddressPointer: u16 = Blockchain.nextPointer;
    private readonly totalStakedPointer: u16 = Blockchain.nextPointer;
    private readonly rewardPoolPointer: u16 = Blockchain.nextPointer;
    private readonly lockedPointer: u16 = Blockchain.nextPointer;
    private readonly tokenSetPointer: u16 = Blockchain.nextPointer;
    private readonly ownerPointer: u16 = Blockchain.nextPointer;

    // Per-user storage maps: Address → StoredU256
    private readonly stakedAmountPointer: u16 = Blockchain.nextPointer;
    private readonly stakeBlockPointer: u16 = Blockchain.nextPointer;
    private readonly pendingRewardPointer: u16 = Blockchain.nextPointer;

    // ── Storage instances ────────────────────────────────────────────────────
    private readonly totalStaked: StoredU256 = new StoredU256(
        this.totalStakedPointer,
        u256.Zero,
    );
    private readonly rewardPool: StoredU256 = new StoredU256(
        this.rewardPoolPointer,
        u256.Zero,
    );
    private readonly locked: StoredU256 = new StoredU256(this.lockedPointer, u256.Zero);
    private readonly _tokenSet: StoredU256 = new StoredU256(this.tokenSetPointer, u256.Zero);
    private readonly _ownerStored: StoredU256 = new StoredU256(this.ownerPointer, u256.Zero);

    private readonly stakedAmounts: AddressMemoryMap<Address, StoredU256> =
        new AddressMemoryMap<Address, StoredU256>(
            this.stakedAmountPointer,
            Address.dead(),
        );
    private readonly stakeBlocks: AddressMemoryMap<Address, StoredU256> =
        new AddressMemoryMap<Address, StoredU256>(
            this.stakeBlockPointer,
            Address.dead(),
        );
    private readonly pendingRewards: AddressMemoryMap<Address, StoredU256> =
        new AddressMemoryMap<Address, StoredU256>(
            this.pendingRewardPointer,
            Address.dead(),
        );

    // ── Constants ────────────────────────────────────────────────────────────
    /** 10% APR expressed in basis points */
    private readonly REWARD_RATE_BPS: u256 = u256.fromU32(1000);
    /** ~6 blocks/hr × 24 × 365 ≈ 52,560 blocks/year on Bitcoin */
    private readonly BLOCKS_PER_YEAR: u256 = u256.fromU32(52560);
    /** Basis-point denominator */
    private readonly BPS_DENOM: u256 = u256.fromU32(10000);

    public constructor() {
        super();
    }

    public override onDeployment(_calldata: Calldata): void {
        // Store deployer as owner
        const deployer: Address = Blockchain.tx.sender;
        this._ownerStored.set(u256.fromBytes(deployer.toBytes(), true));
    }

    // ── Entry-point routing ──────────────────────────────────────────────────
    public override callMethod(calldata: Calldata): BytesWriter {
        const selector: Selector = calldata.readSelector();
        switch (selector) {
            case this.stakeSelector:
                return this.stake(calldata);
            case this.unstakeSelector:
                return this.unstake(calldata);
            case this.claimRewardSelector:
                return this.claimReward(calldata);
            case this.getStakeInfoSelector:
                return this.getStakeInfo(calldata);
            case this.setYieldTokenSelector:
                return this.setYieldToken(calldata);
            default:
                return super.callMethod(calldata);
        }
    }

    // ── Reentrancy guard ─────────────────────────────────────────────────────
    private enterGuard(): void {
        if (u256.eq(this.locked.get(), u256.One)) {
            throw new Revert('YieldVault: reentrant call');
        }
        this.locked.set(u256.One);
    }

    private exitGuard(): void {
        this.locked.set(u256.Zero);
    }

    // ── Reward calculation (pure) ─────────────────────────────────────────────
    /**
     * Calculates accrued reward using SafeMath throughout.
     *
     * reward = amount * blocksElapsed * RATE_BPS / BLOCKS_PER_YEAR / BPS_DENOM
     *
     * Division is done last to preserve precision, order chosen to prevent
     * intermediate overflow (u256 is 256-bit so safe for all realistic values).
     */
    private calculateReward(amount: u256, fromBlock: u256, toBlock: u256): u256 {
        if (u256.gte(fromBlock, toBlock)) {
            return u256.Zero;
        }

        const blocksElapsed: u256 = SafeMath.sub(toBlock, fromBlock);

        // Numerator: amount * blocksElapsed * REWARD_RATE_BPS
        const step1: u256 = SafeMath.mul(amount, blocksElapsed);
        const numerator: u256 = SafeMath.mul(step1, this.REWARD_RATE_BPS);

        // Denominator: BLOCKS_PER_YEAR * BPS_DENOM
        const denominator: u256 = SafeMath.mul(this.BLOCKS_PER_YEAR, this.BPS_DENOM);

        return SafeMath.div(numerator, denominator);
    }

    // ── stake ────────────────────────────────────────────────────────────────
    /**
     * @dev Lock YIELD tokens into the vault.
     * Accumulates any pending reward before updating state.
     */
    @method({ name: 'amount', type: ABIDataTypes.UINT256 })
    @returns({ name: 'success', type: ABIDataTypes.BOOL })
    private stake(calldata: Calldata): BytesWriter {
        this.enterGuard();

        const sender: Address = Blockchain.tx.sender;
        const amount: u256 = calldata.readU256();
        const currentBlock: u256 = u256.fromU64(Blockchain.block.number);

        if (u256.eq(amount, u256.Zero)) {
            this.exitGuard();
            throw new Revert('YieldVault: stake amount must be > 0');
        }

        // ── Accumulate existing rewards (if re-staking) ──────────────────────
        const existingAmount: u256 = this.stakedAmounts.get(sender).get();
        if (u256.gt(existingAmount, u256.Zero)) {
            const fromBlock: u256 = this.stakeBlocks.get(sender).get();
            const accrued: u256 = this.calculateReward(existingAmount, fromBlock, currentBlock);
            const current: StoredU256 = this.pendingRewards.get(sender);
            current.set(SafeMath.add(current.get(), accrued));
        }

        // ── EFFECTS: Update state before external call ───────────────────────
        const newStaked: u256 = SafeMath.add(existingAmount, amount);
        this.stakedAmounts.get(sender).set(newStaked);
        this.stakeBlocks.get(sender).set(currentBlock);
        this.totalStaked.set(SafeMath.add(this.totalStaked.get(), amount));

        // ── INTERACTIONS: transferFrom user → vault ──────────────────────────
        this._transferFrom(sender, Blockchain.contractAddress, amount);

        this.exitGuard();

        const writer = new BytesWriter(1);
        writer.writeBoolean(true);
        return writer;
    }

    // ── unstake ──────────────────────────────────────────────────────────────
    /**
     * @dev Withdraw all staked YIELD tokens + pending rewards.
     */
    @method()
    @returns({ name: 'amount', type: ABIDataTypes.UINT256 }, { name: 'reward', type: ABIDataTypes.UINT256 })
    private unstake(_calldata: Calldata): BytesWriter {
        this.enterGuard();

        const sender: Address = Blockchain.tx.sender;
        const currentBlock: u256 = u256.fromU64(Blockchain.block.number);

        const stakedAmount: u256 = this.stakedAmounts.get(sender).get();
        if (u256.eq(stakedAmount, u256.Zero)) {
            this.exitGuard();
            throw new Revert('YieldVault: nothing staked');
        }

        const fromBlock: u256 = this.stakeBlocks.get(sender).get();
        const accrued: u256 = this.calculateReward(stakedAmount, fromBlock, currentBlock);
        const accumulated: u256 = this.pendingRewards.get(sender).get();
        const totalReward: u256 = SafeMath.add(accumulated, accrued);

        // ── EFFECTS ─────────────────────────────────────────────────────────
        this.stakedAmounts.get(sender).set(u256.Zero);
        this.stakeBlocks.get(sender).set(u256.Zero);
        this.pendingRewards.get(sender).set(u256.Zero);
        this.totalStaked.set(SafeMath.sub(this.totalStaked.get(), stakedAmount));

        // ── INTERACTIONS: send principal + rewards ───────────────────────────
        this._transfer(sender, stakedAmount);
        if (u256.gt(totalReward, u256.Zero)) {
            this._mintReward(sender, totalReward);
        }

        this.exitGuard();

        const writer = new BytesWriter(64);
        writer.writeU256(stakedAmount);
        writer.writeU256(totalReward);
        return writer;
    }

    // ── claimReward ──────────────────────────────────────────────────────────
    /**
     * @dev Claim accrued rewards without unstaking.
     */
    @method()
    @returns({ name: 'reward', type: ABIDataTypes.UINT256 })
    private claimReward(_calldata: Calldata): BytesWriter {
        this.enterGuard();

        const sender: Address = Blockchain.tx.sender;
        const currentBlock: u256 = u256.fromU64(Blockchain.block.number);

        const stakedAmount: u256 = this.stakedAmounts.get(sender).get();
        if (u256.eq(stakedAmount, u256.Zero)) {
            this.exitGuard();
            throw new Revert('YieldVault: nothing staked');
        }

        const fromBlock: u256 = this.stakeBlocks.get(sender).get();
        const accrued: u256 = this.calculateReward(stakedAmount, fromBlock, currentBlock);
        const accumulated: u256 = this.pendingRewards.get(sender).get();
        const totalReward: u256 = SafeMath.add(accumulated, accrued);

        if (u256.eq(totalReward, u256.Zero)) {
            this.exitGuard();
            throw new Revert('YieldVault: no reward to claim');
        }

        // ── EFFECTS ─────────────────────────────────────────────────────────
        this.pendingRewards.get(sender).set(u256.Zero);
        // Reset accumulation window to current block
        this.stakeBlocks.get(sender).set(currentBlock);

        // ── INTERACTIONS ─────────────────────────────────────────────────────
        this._mintReward(sender, totalReward);

        this.exitGuard();

        const writer = new BytesWriter(32);
        writer.writeU256(totalReward);
        return writer;
    }

    // ── getStakeInfo ─────────────────────────────────────────────────────────
    /**
     * @dev View: returns staked amount, stake block, and pending reward for any address.
     */
    @method({ name: 'staker', type: ABIDataTypes.ADDRESS })
    @returns(
        { name: 'stakedAmount', type: ABIDataTypes.UINT256 },
        { name: 'stakeBlock', type: ABIDataTypes.UINT256 },
        { name: 'pendingReward', type: ABIDataTypes.UINT256 },
    )
    private getStakeInfo(calldata: Calldata): BytesWriter {
        const staker: Address = calldata.readAddress();
        const currentBlock: u256 = u256.fromU64(Blockchain.block.number);

        const stakedAmount: u256 = this.stakedAmounts.get(staker).get();
        const fromBlock: u256 = this.stakeBlocks.get(staker).get();
        const accrued: u256 = this.calculateReward(stakedAmount, fromBlock, currentBlock);
        const accumulated: u256 = this.pendingRewards.get(staker).get();
        const totalPending: u256 = SafeMath.add(accumulated, accrued);

        const writer = new BytesWriter(96);
        writer.writeU256(stakedAmount);
        writer.writeU256(fromBlock);
        writer.writeU256(totalPending);
        return writer;
    }

    // ── setYieldToken ─────────────────────────────────────────────────────────
    /**
     * @dev Owner-only: register the YIELD token address. Can only be called once.
     * Must be called once after YieldCoin is deployed.
     */
    @method({ name: 'token', type: ABIDataTypes.ADDRESS })
    @returns({ name: 'success', type: ABIDataTypes.BOOL })
    private setYieldToken(calldata: Calldata): BytesWriter {
        // L-03 fix: one-time guard
        if (u256.eq(this._tokenSet.get(), u256.One)) {
            throw new Revert('YieldVault: token already set');
        }

        // M-01 fix: use stored owner, not tx.origin
        const owner = new Address(this._ownerStored.get().toBytes(true));
        if (!Blockchain.tx.sender.equals(owner)) {
            throw new Revert('YieldVault: only owner');
        }

        const token: Address = calldata.readAddress();
        this._setYieldTokenAddr(token);
        this._tokenSet.set(u256.One);

        const writer = new BytesWriter(1);
        writer.writeBoolean(true);
        return writer;
    }

    // ── Internal helpers ─────────────────────────────────────────────────────
    private _yieldToken: StoredU256 = new StoredU256(this.yieldTokenAddressPointer, u256.Zero);

    private _setYieldTokenAddr(token: Address): void {
        // Pack address bytes into u256 for storage
        const bytes = token.toBytes();
        const packed = u256.fromBytes(bytes, true);
        this._yieldToken.set(packed);
    }

    private _getYieldTokenAddr(): Address {
        const packed = this._yieldToken.get();
        const bytes = packed.toBytes(true);
        return new Address(bytes);
    }

    /**
     * Call transferFrom on YieldCoin contract: user → vault
     */
    private _transferFrom(from: Address, to: Address, amount: u256): void {
        const tokenAddr = this._getYieldTokenAddr();
        // Build transferFrom calldata
        // selector: transferFrom(address,address,uint256)
        const selector: Selector = encodeSelector('transferFrom(address,address,uint256)');
        const callWriter = new BytesWriter(4 + 32 + 32 + 32);
        callWriter.writeSelector(selector);
        callWriter.writeAddress(from);
        callWriter.writeAddress(to);
        callWriter.writeU256(amount);
        const result = Blockchain.call(tokenAddr, callWriter.getBuffer());
        if (!result) {
            throw new Revert('YieldVault: transferFrom failed');
        }
    }

    /**
     * Call transfer on YieldCoin contract: vault → user (return principal)
     */
    private _transfer(to: Address, amount: u256): void {
        const tokenAddr = this._getYieldTokenAddr();
        const selector: Selector = encodeSelector('transfer(address,uint256)');
        const callWriter = new BytesWriter(4 + 32 + 32);
        callWriter.writeSelector(selector);
        callWriter.writeAddress(to);
        callWriter.writeU256(amount);
        const result = Blockchain.call(tokenAddr, callWriter.getBuffer());
        if (!result) {
            throw new Revert('YieldVault: transfer failed');
        }
    }

    /**
     * Mint reward tokens to staker via YieldCoin.mint()
     */
    private _mintReward(to: Address, amount: u256): void {
        const tokenAddr = this._getYieldTokenAddr();
        const selector: Selector = encodeSelector('mint(address,uint256)');
        const callWriter = new BytesWriter(4 + 32 + 32);
        callWriter.writeSelector(selector);
        callWriter.writeAddress(to);
        callWriter.writeU256(amount);
        const result = Blockchain.call(tokenAddr, callWriter.getBuffer());
        if (!result) {
            throw new Revert('YieldVault: reward mint failed');
        }
    }
}
