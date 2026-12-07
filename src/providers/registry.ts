import type { VideoGenerationProvider } from "./types.ts";

export class ProviderRegistry {
  private readonly providers = new Map<string, VideoGenerationProvider>();

  register(provider: VideoGenerationProvider): this {
    if (this.providers.has(provider.id)) throw new Error(`Provider "${provider.id}" is already registered`);
    this.providers.set(provider.id, provider);
    return this;
  }

  get(id: string): VideoGenerationProvider {
    const provider = this.providers.get(id);
    if (!provider) throw new Error(`Unknown provider "${id}"`);
    return provider;
  }

  list(): VideoGenerationProvider[] {
    return [...this.providers.values()];
  }
}
