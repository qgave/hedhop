import { tryGetRequestContext, RESOURCE_KEYS } from '../../runtime/core/request-context';

const DEFAULT_ARENA_SIZE = 64 * 1024;

type TypedArrayConstructor<T extends ArrayBufferView> = {
    new(buffer: ArrayBuffer, byteOffset: number, length: number): T;
    readonly BYTES_PER_ELEMENT: number;
};

export interface ArenaStats {
    totalAllocated: number;
    blocksUsed: number;
    blockSize: number;
    peakAllocated: number;
}

export interface ArenaOptions {
    initialSize?: number;
    maxBlocks?: number;
}

export interface ArenaSavepoint {
    block: number;
    offset: number;
}


export class ArenaAllocator {
    private blocks: ArrayBuffer[] = [];
    private currentBlock = 0;
    private offset = 0;
    private readonly blockSize: number;
    private readonly maxBlocks: number;
    private peakAllocated = 0;

    constructor(options: ArenaOptions = {}) {
        this.blockSize = options.initialSize ?? DEFAULT_ARENA_SIZE;
        this.maxBlocks = options.maxBlocks ?? Infinity;
        this.blocks.push(new ArrayBuffer(this.blockSize));
    }

    alloc<T extends ArrayBufferView>(Ctor: TypedArrayConstructor<T>, count: number): T {
        const byteLength = count * Ctor.BYTES_PER_ELEMENT;
        const alignment = Ctor.BYTES_PER_ELEMENT;
        const alignedOffset = this.align(this.offset, alignment);
        const currentBlockSize = this.blocks[this.currentBlock].byteLength;

        if (alignedOffset + byteLength > currentBlockSize) {
            this.grow(byteLength);
            const newBlockSize = this.blocks[this.currentBlock].byteLength;
            if (byteLength > newBlockSize) {
                throw new Error(`Allocation of ${byteLength} bytes exceeds max block size`);
            }
            const view = new Ctor(this.blocks[this.currentBlock], 0, count);
            this.offset = byteLength;
            this.updatePeak();
            return view;
        }

        const view = new Ctor(this.blocks[this.currentBlock], alignedOffset, count);
        this.offset = alignedOffset + byteLength;
        this.updatePeak();
        return view;
    }

    allocBytes(byteLength: number): Uint8Array {
        return this.alloc(Uint8Array, byteLength);
    }

    save(): ArenaSavepoint {
        return { block: this.currentBlock, offset: this.offset };
    }

    restore(savepoint: ArenaSavepoint): void {
        if (savepoint.block > this.currentBlock) return;
        this.currentBlock = savepoint.block;
        this.offset = savepoint.offset;
    }

    reset(): void {
        this.currentBlock = 0;
        this.offset = 0;
        if (this.blocks.length > 1) this.blocks.length = 1;
    }

    getStats(): ArenaStats {
        const totalAllocated = this.currentBlock * this.blockSize + this.offset;
        return {
            totalAllocated,
            blocksUsed: this.currentBlock + 1,
            blockSize: this.blockSize,
            peakAllocated: this.peakAllocated,
        };
    }

    private updatePeak(): void {
        const current = this.currentBlock * this.blockSize + this.offset;
        if (current > this.peakAllocated) {
            this.peakAllocated = current;
        }
    }

    private align(offset: number, alignment: number): number {
        return (offset + alignment - 1) & ~(alignment - 1);
    }

    private grow(minSize: number): void {
        if (this.blocks.length >= this.maxBlocks) {
            throw new Error(`Arena exceeded max blocks (${this.maxBlocks})`);
        }
        const newSize = Math.max(this.blockSize, minSize);
        this.blocks.push(new ArrayBuffer(newSize));
        this.currentBlock++;
        this.offset = 0;
    }
}

let legacyArena: ArenaAllocator | null = null;


export function getRequestArena(): ArenaAllocator {
    const ctx = tryGetRequestContext();
    if (ctx) {
        const existing = ctx.getResource<ArenaAllocator>(RESOURCE_KEYS.ARENA);
        if (existing) return existing;
        ctx.registerResource(RESOURCE_KEYS.ARENA, () =>
            new ArenaAllocator({ initialSize: DEFAULT_ARENA_SIZE })
        );
        return ctx.getResource<ArenaAllocator>(RESOURCE_KEYS.ARENA) ?? new ArenaAllocator({ initialSize: DEFAULT_ARENA_SIZE });
    }

    if (!legacyArena && typeof process !== 'undefined' && process.env?.NODE_ENV === 'development') {
        console.warn('[Hedhop] getRequestArena() called outside request context');
    }

    if (!legacyArena) {
        legacyArena = new ArenaAllocator({ initialSize: DEFAULT_ARENA_SIZE });
    }
    return legacyArena;
}

export function resetRequestArena(): void {
    const ctx = tryGetRequestContext();
    if (ctx) {
        ctx.getResource<ArenaAllocator>(RESOURCE_KEYS.ARENA)?.reset();
    } else {
        legacyArena?.reset();
    }
}
