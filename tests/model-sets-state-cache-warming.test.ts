import { describe, expect, it } from 'vitest';
import { FALLBACK_PROVIDER_PRESETS } from '../src/renderer/hooks/api-config-shared';
import {
  buildConfigSets,
  buildModelSetSavePayload,
  createModelSetsState,
  hasUnsavedModelSetChanges,
  modelSetsReducer,
  type ModelSetsState,
} from '../src/renderer/hooks/model-sets-state';

/**
 * The cache-warming mode in the Model Sets form: a field of the set, on the draft like the
 * thinking level, in the unsaved-changes signature and the save payload. Whether pi can warm
 * the model only decides whether the field shows; it never changes the stored mode.
 */

function loaded(cacheWarming?: string): ModelSetsState {
  const state = createModelSetsState(
    {
      provider: 'anthropic',
      model: 'claude-opus-5-5',
      activeConfigSetId: 'default',
      configSets: [
        {
          id: 'default',
          name: 'Default',
          isSystem: true,
          provider: 'anthropic',
          model: 'claude-opus-5-5',
          enableThinking: false,
          thinkingLevel: 'off',
          ...(cacheWarming === undefined ? {} : { cacheWarming }),
          updatedAt: '2026-12-01T00:00:00.000Z',
        },
      ],
    } as never,
    FALLBACK_PROVIDER_PRESETS
  );
  // As the hook does once the config has loaded.
  return modelSetsReducer(state, {
    type: 'APPLY_PERSISTED',
    configSets: state.configSets,
    activeConfigSetId: state.activeConfigSetId,
    draft: state.draft,
  });
}

describe('the cache-warming mode in the Model Sets form', () => {
  it("loads a set saved before the field existed as 'streaming', and an unknown value too", () => {
    expect(loaded().draft.cacheWarming).toBe('streaming');
    expect(loaded('whenever').draft.cacheWarming).toBe('streaming');
    expect(loaded('idle').draft.cacheWarming).toBe('idle');
    expect(
      buildConfigSets({ configSets: [{ id: 'a', provider: 'anthropic' }] } as never)[0]
    ).toMatchObject({ cacheWarming: 'streaming' });
  });

  it('a change marks the form unsaved and goes into the save payload', () => {
    let state = loaded('streaming');
    expect(hasUnsavedModelSetChanges(state)).toBe(false);

    state = modelSetsReducer(state, { type: 'SET_CACHE_WARMING', payload: 'idle' });
    expect(hasUnsavedModelSetChanges(state)).toBe(true);
    expect(buildModelSetSavePayload(state.draft, 'default')).toMatchObject({
      cacheWarming: 'idle',
    });

    state = modelSetsReducer(state, { type: 'SET_CACHE_WARMING', payload: 'streaming' });
    expect(hasUnsavedModelSetChanges(state)).toBe(false);
  });

  it('support is unknown until main answers, and an answer leaves the mode alone', () => {
    let state = loaded('idle');
    expect(state.cacheWarmingSupport).toBeNull();

    state = modelSetsReducer(state, { type: 'SET_CACHE_WARMING_SUPPORT', payload: false });
    expect(state.cacheWarmingSupport).toBe(false);
    expect(state.draft.cacheWarming).toBe('idle');
    expect(hasUnsavedModelSetChanges(state)).toBe(false);

    state = modelSetsReducer(state, { type: 'SET_CACHE_WARMING_SUPPORT', payload: null });
    expect(state.cacheWarmingSupport).toBeNull();
  });
});
