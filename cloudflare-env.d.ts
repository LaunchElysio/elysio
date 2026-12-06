declare namespace Cloudflare {
  interface Env {
    NEON_WALLET_DATABASE_URL?: string;
    GMGN_API_KEY?: string;
    DB?: D1Database;
    BUCKET?: R2Bucket;
  }
}
