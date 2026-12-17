import { useEffect, useId, useMemo, useState } from 'preact/hooks';
import { FOOD_SOURCE_LABEL, searchFoods, type CatalogFood } from '../../domain/food-catalog';
import type { ScreenProps } from '../tabs';
import { formatKcal } from './food-form';

interface FoodSearchProps extends ScreenProps {
  /** Alimento escolhido na lista. */
  onPick: (food: CatalogFood) => void;
  /** "Não achei o alimento": abre o cadastro de alimento próprio (opção secundária). */
  onNotFound: () => void;
}

/** Quantos resultados aparecem de uma vez (o resto pede uma busca mais precisa). */
const RESULT_LIMIT = 30;
/** Quantos recentes aparecem com a busca vazia. */
const RECENT_LIMIT = 10;

interface Catalog {
  foods: readonly CatalogFood[];
  recentRefs: string[];
}

function FoodButton({ food, onPick }: { food: CatalogFood; onPick: (food: CatalogFood) => void }) {
  return (
    <li>
      <button type="button" class="btn food-search__option" onClick={() => onPick(food)}>
        <span class="food-search__name">{food.name}</span>
        <span class="food-search__detail muted">{` · ${formatKcal(food.per100g.energyMilliKcal)} em 100 g`}</span>
      </button>
    </li>
  );
}

/**
 * Busca no catálogo TACO (H16): carrega o asset sob demanda ao montar, ignora
 * acento e maiúscula, recentes primeiro. Mostra "Fonte: TACO/NEPA-UNICAMP".
 */
export function FoodSearch({ data, onPick, onNotFound }: FoodSearchProps) {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  // Ids únicos: a busca aparece no registro da refeição e no formulário de horário ao mesmo tempo.
  const inputId = useId();
  const hintId = `${inputId}-dica`;

  useEffect(() => {
    let active = true;
    Promise.all([data.foodCatalog.catalog(), data.foodCatalog.recentRefs()])
      .then(([foods, recentRefs]) => {
        if (active) setCatalog({ foods, recentRefs });
      })
      .catch(() => {
        if (active) setLoadError('Não foi possível carregar a lista de alimentos. Tente abrir a aba de novo.');
      });
    return () => {
      active = false;
    };
  }, [data]);

  const searching = query.trim() !== '';

  const results = useMemo(
    () => (catalog && searching ? searchFoods(catalog.foods, query, catalog.recentRefs) : []),
    [catalog, query, searching],
  );

  const recents = useMemo(() => {
    if (!catalog) return [];
    const byRef = new Map(catalog.foods.map((f) => [f.ref, f]));
    return catalog.recentRefs.flatMap((ref) => byRef.get(ref) ?? []).slice(0, RECENT_LIMIT);
  }, [catalog]);

  const shown = results.slice(0, RESULT_LIMIT);

  return (
    <div class="food-search">
      <div class="field">
        <label for={inputId}>Buscar alimento</label>
        <input
          id={inputId}
          type="search"
          autoComplete="off"
          enterKeyHint="search"
          value={query}
          onInput={(e) => setQuery((e.currentTarget as HTMLInputElement).value)}
          onKeyDown={(e) => {
            // Dentro do formulário da refeição, Enter não registra a refeição pela metade.
            if (e.key === 'Enter') e.preventDefault();
          }}
          aria-describedby={hintId}
        />
        <p id={hintId} class="field__hint">
          Digite parte do nome, como “arroz” ou “feij”.
        </p>
      </div>

      {loadError && (
        <p role="alert" class="notice">
          {loadError}
        </p>
      )}
      {!catalog && !loadError && <p class="muted">Carregando alimentos…</p>}

      {catalog && searching && shown.length > 0 && (
        <ul class="food-search__list" aria-label="Resultados da busca">
          {shown.map((food) => (
            <FoodButton key={food.ref} food={food} onPick={onPick} />
          ))}
        </ul>
      )}
      {catalog && !searching && recents.length > 0 && (
        <>
          <p class="food-search__caption" aria-hidden="true">
            Alimentos recentes
          </p>
          <ul class="food-search__list" aria-label="Alimentos recentes">
            {recents.map((food) => (
              <FoodButton key={food.ref} food={food} onPick={onPick} />
            ))}
          </ul>
        </>
      )}

      <p class="muted" aria-live="polite">
        {catalog && searching && results.length === 0 && 'Nenhum alimento encontrado.'}
        {catalog && results.length > RESULT_LIMIT && `Mostrando ${RESULT_LIMIT} de ${results.length}. Digite mais para refinar.`}
      </p>

      <p class="food-search__source muted">{FOOD_SOURCE_LABEL}</p>
      <button type="button" class="btn food-search__not-found" onClick={onNotFound}>
        Não achei o alimento
      </button>
    </div>
  );
}
