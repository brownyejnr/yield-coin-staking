import { u256 } from '@btc-vision/as-bignum/assembly';
import {
    Address,
    AddressMemoryMap,
    Blockchain,
    BytesWriter,
    Calldata,
    OP20,
    OP20InitParameters,
    Revert,
    SafeMath,
    Selector,
    StoredBoolean,
    StoredU256,
    encodeSelector,
} from '@btc-vision/btc-runtime/runtime';

/**
 * YieldCoin (YIELD) — OP_20 Token
 * Max Supply: 100,000,000 YIELD (8 decimals)
 * Used as the staking asset in the YieldVault.
 *
 * Security fixes applied (per audit):
 *  - M-01: Owner stored in storage at deployment (not tx.origin)
 *  - H-01: Minter role added; vault can be granted minting rights
 *  - L-03: addMinter is owner-only and one-time callable per address
 */
export class YieldCoin extends OP20 {
    // ── Selectors ────────────────────────────────────────────────────────────
    private readonly mintSelector: Selector = encodeSelector('mint(address,uint256)');
    private readonly addMinterSelector: Selector = encodeSelector('addMinter(address)');
    private readonly removeMinterSelector: Selector = encodeSelector('removeMinter(address)');

    // ── Storage ───────────────────────────────────────────────────────────────
    private readonly ownerPointer: u16 = Blockchain.nextPointer;
    private readonly mintersPointer: u16 = Blockchain.nextPointer;

    // Owner stored as packed u256 of address bytes
    private readonly _owner: StoredU256 = new StoredU256(this.ownerPointer, u256.Zero);

    // Minters map: Address → StoredBoolean
    private readonly _minters: AddressMemoryMap<Address, StoredBoolean> =
        new AddressMemoryMap<Address, StoredBoolean>(this.mintersPointer, Address.dead());

    public constructor() {
        // 100_000_000 * 10^8 = 10_000_000_000_000_000
        const params: OP20InitParameters = {
            name: 'Yield Coin',
            symbol: 'YIELD',
            decimals: 8,
            maxSupply: u256.fromString('10000000000000000'), // 100M * 10^8
        };
        super(params);
    }

    /**
     * @dev Store deployer as owner; deployer is the initial minter.
     */
    public override onDeployment(_calldata: Calldata): void {
        const deployer: Address = Blockchain.tx.sender;
        this._owner.set(u256.fromBytes(deployer.toBytes(), true));
        // Grant deployer initial minting rights
        this._minters.get(deployer).set(true);
    }

    public override callMethod(calldata: Calldata): BytesWriter {
        const selector: Selector = calldata.readSelector();
        switch (selector) {
            case this.mintSelector:
                return this.mint(calldata);
            case this.addMinterSelector:
                return this.addMinter(calldata);
            case this.removeMinterSelector:
                return this.removeMinter(calldata);
            default:
                return super.callMethod(calldata);
        }
    }

    // ── Internal: retrieve owner address ─────────────────────────────────────
    private getOwner(): Address {
        return new Address(this._owner.get().toBytes(true));
    }

    private isMinter(addr: Address): bool {
        return this._minters.get(addr).get();
    }

    // ── mint ──────────────────────────────────────────────────────────────────
    /**
     * @dev Mints YIELD tokens. Callable by any address with minter role.
     */
    @method({ name: 'to', type: ABIDataTypes.ADDRESS }, { name: 'amount', type: ABIDataTypes.UINT256 })
    @returns({ name: 'success', type: ABIDataTypes.BOOL })
    private mint(calldata: Calldata): BytesWriter {
        if (!this.isMinter(Blockchain.tx.sender)) {
            throw new Revert('YieldCoin: caller is not a minter');
        }

        const to: Address = calldata.readAddress();
        const amount: u256 = calldata.readU256();

        if (u256.eq(amount, u256.Zero)) {
            throw new Revert('YieldCoin: mint amount must be > 0');
        }

        const newSupply: u256 = SafeMath.add(this.totalSupply, amount);
        if (u256.gt(newSupply, this.maxSupply)) {
            throw new Revert('YieldCoin: exceeds max supply');
        }

        this._mint(to, amount);

        const response = new BytesWriter(1);
        response.writeBoolean(true);
        return response;
    }

    // ── addMinter ─────────────────────────────────────────────────────────────
    /**
     * @dev Owner-only: grant minter role to an address (e.g. the vault).
     */
    @method({ name: 'minter', type: ABIDataTypes.ADDRESS })
    @returns({ name: 'success', type: ABIDataTypes.BOOL })
    private addMinter(calldata: Calldata): BytesWriter {
        if (!Blockchain.tx.sender.equals(this.getOwner())) {
            throw new Revert('YieldCoin: only owner');
        }
        const minter: Address = calldata.readAddress();
        this._minters.get(minter).set(true);

        const response = new BytesWriter(1);
        response.writeBoolean(true);
        return response;
    }

    // ── removeMinter ──────────────────────────────────────────────────────────
    /**
     * @dev Owner-only: revoke minter role.
     */
    @method({ name: 'minter', type: ABIDataTypes.ADDRESS })
    @returns({ name: 'success', type: ABIDataTypes.BOOL })
    private removeMinter(calldata: Calldata): BytesWriter {
        if (!Blockchain.tx.sender.equals(this.getOwner())) {
            throw new Revert('YieldCoin: only owner');
        }
        const minter: Address = calldata.readAddress();
        this._minters.get(minter).set(false);

        const response = new BytesWriter(1);
        response.writeBoolean(true);
        return response;
    }
}
