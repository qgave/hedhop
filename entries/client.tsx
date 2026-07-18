// Browser entry: hydrates the RSC document and wires SPA navigation and actions.
import { startClientEntry } from '#entry-runtime/client';

const dev = Boolean(import.meta.env?.DEV);
void startClientEntry({ dev });
