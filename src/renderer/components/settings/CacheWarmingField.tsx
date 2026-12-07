import { useTranslation } from 'react-i18next';
import type { useModelSetForm } from '../../hooks/useModelSetForm';
import { CACHE_WARMING_MODES } from '../../../shared/cache-warming';

interface CacheWarmingFieldProps {
  form: ReturnType<typeof useModelSetForm>;
}

/**
 * pi's cache-warming mode for the open config set: off, while answering, or also after the
 * answer. Each repeat pi sends to keep the provider's prompt cache is a paid request.
 *
 * Shown only when main says pi can warm the model (`cacheWarmingSupport === true`); for any
 * other model the choice would change nothing, so it is hidden and the stored mode is kept.
 * A custom endpoint gets one more line: pi weighs a repeat against its catalogue's prices for
 * the model, not against what the endpoint charges.
 *
 * Design: docs/design/cache-warming-per-model-set.md.
 */
export function CacheWarmingField({ form }: CacheWarmingFieldProps) {
  const { t } = useTranslation();
  const { provider, cacheWarming, cacheWarmingSupport, setCacheWarming, isLocked } = form;

  if (cacheWarmingSupport !== true) return null;

  return (
    <div className="space-y-2 py-5 border-b border-border-muted">
      <div className="text-xs font-medium text-text-primary">{t('api.cacheWarming')}</div>
      <div className="text-xs text-text-muted">{t('api.cacheWarmingHint')}</div>
      {provider === 'custom' && (
        <div className="text-xs text-text-muted">{t('api.cacheWarmingCustomHint')}</div>
      )}
      <div className="flex flex-wrap gap-1 pt-1" role="group" aria-label={t('api.cacheWarming')}>
        {CACHE_WARMING_MODES.map((mode) => (
          <button
            key={mode}
            type="button"
            onClick={() => setCacheWarming(mode)}
            disabled={isLocked}
            aria-pressed={cacheWarming === mode}
            className={[
              'px-3 py-1 rounded text-xs font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60 disabled:cursor-not-allowed',
              cacheWarming === mode
                ? 'bg-accent text-white'
                : 'bg-bg-tertiary text-text-muted hover:bg-bg-secondary hover:text-text-primary',
            ].join(' ')}
          >
            {t(`api.cacheWarmingOption.${mode}`)}
          </button>
        ))}
      </div>
    </div>
  );
}
