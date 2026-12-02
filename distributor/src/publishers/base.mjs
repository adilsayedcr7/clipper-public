/**
 * Base Publisher Interface
 */
export class BasePublisher {
  constructor(platform) {
    this.platform = platform;
  }

  /**
   * Upload and publish a video post.
   * @param {Object} post Database post record joined with account and clip
   * @returns {Promise<{ ok: boolean, live_url: string, media_id?: string, error?: string }>}
   */
  async publish(post) {
    throw new Error(`publish() not implemented for ${this.platform}`);
  }
}
