import type { ChatGenerateDispatchCompanion } from '../chatGenerate.dispatch';


/** [Perplexity, Chat Completions] completion_tokens leaves the reasoning tokens out: add them to the output, which includes them everywhere else. */
export function createPerplexityUsageCompanion(): ChatGenerateDispatchCompanion {
  return {
    name: 'perplexity-usage',
    onParticle: particle => {
      if (!('cg' in particle) || particle.cg !== 'set-metrics') return particle;
      const { TOut, TOutR } = particle.metrics;
      return TOut === undefined || !TOutR ? particle : { ...particle, metrics: { ...particle.metrics, TOut: TOut + TOutR } };
    },
  };
}
