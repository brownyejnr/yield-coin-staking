import { Blockchain } from '@btc-vision/btc-runtime/runtime';
import { YieldCoin } from './YieldCoin';
import { revertOnError } from '@btc-vision/btc-runtime/runtime/abort/abort';

// Factory: create a fresh instance on every invocation
Blockchain.contract = (): YieldCoin => {
    return new YieldCoin();
};

// Required runtime exports
export * from '@btc-vision/btc-runtime/runtime/exports';

// Required abort handler
export function abort(message: string, fileName: string, line: u32, column: u32): void {
    revertOnError(message, fileName, line, column);
}
