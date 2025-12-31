import { createGzip, createBrotliCompress, type BrotliOptions, type ZlibOptions } from 'zlib';
import { pipeline } from 'stream/promises';
import { createReadStream, createWriteStream } from 'fs';
import { constants } from 'zlib';

export interface CompressionOptions {
    level?: number;
    threshold?: number;
    extensions?: string[];
}

const DEFAULT_EXTENSIONS = new Set([
    '.js', '.mjs', '.css', '.html', '.json', '.svg', '.xml', '.txt', '.md'
]);

export function shouldCompress(filename: string, options: CompressionOptions = {}): boolean {
    if (options.extensions) {
        return options.extensions.some(ext => filename.endsWith(ext));
    }
    const ext = filename.substring(filename.lastIndexOf('.'));
    return DEFAULT_EXTENSIONS.has(ext);
}

type CompressionAlgorithm = 'gzip' | 'brotli';

export async function compressFile(
    input: string,
    output: string,
    algorithm: CompressionAlgorithm = 'gzip',
    options: CompressionOptions = {}
): Promise<void> {
    const level = options.level ?? (algorithm === 'brotli' ? 4 : 6);

    const stream = algorithm === 'gzip'
        ? createGzip({ level } as ZlibOptions)
        : createBrotliCompress({
            params: { [constants.BROTLI_PARAM_QUALITY]: level }
        } as BrotliOptions);

    await pipeline(createReadStream(input), stream, createWriteStream(output));
}

export function getCompressionRatio(original: number, compressed: number): number {
    if (original === 0) return 0;
    return ((original - compressed) / original) * 100;
}

export function formatBytes(bytes: number): string {
    if (bytes === 0) return '0 B';
    const i = Math.floor(Math.log(bytes) / Math.log(1024));
    return `${(bytes / Math.pow(1024, i)).toFixed(2)} ${['B', 'KB', 'MB', 'GB'][i]}`;
}
