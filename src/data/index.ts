import { RotinaDB } from './db';
import { FieldCipher } from './field-cipher';
import { ProfileRepository } from './repositories/profile-repo';
import { WaterRepository } from './repositories/water-repo';
import { MedicationRepository } from './repositories/medication-repo';
import { TrainingRepository } from './repositories/training-repo';
import { BackupService } from './backup-service';
import { DeleteService } from './delete-service';
import { NutritionRepository } from './repositories/nutrition-repo';
import { XpRepository } from './repositories/xp-repo';
import { FocusRepository } from './repositories/focus-repo';
import { ConsentRepository } from './repositories/consent-repo';
import { CycleRepository } from './repositories/cycle-repo';
import { EnergyRepository } from './repositories/energy-repo';
import { FoodCatalogRepository } from './repositories/food-catalog-repo';
import { MealScheduleRepository } from './repositories/meal-schedule-repo';
import { DaySummaryRepository } from './repositories/day-summary-repo';
import { EvolutionRepository } from './repositories/evolution-repo';
import { EventQueueDB } from './event-queue';
import { EventConsolidator } from './event-consolidator';

/**
 * Ponto único de montagem da camada de dados ("composition root").
 * A UI recebe este objeto; testes criam um com `new RotinaDB('teste-x')` + fake-indexeddb.
 */
export interface DataLayer {
  db: RotinaDB;
  cipher: FieldCipher;
  profile: ProfileRepository;
  water: WaterRepository;
  medication: MedicationRepository;
  training: TrainingRepository;
  backup: BackupService;
  deletion: DeleteService;
  // corte 2
  nutrition: NutritionRepository;
  xp: XpRepository;
  focus: FocusRepository;
  consent: ConsentRepository;
  cycle: CycleRepository;
  energy: EnergyRepository;
  // corte 3
  foodCatalog: FoodCatalogRepository;
  mealSchedule: MealScheduleRepository;
  daySummary: DaySummaryRepository;
  evolution: EvolutionRepository;
  /** Fila do service worker (IndexedDB separado) e a consolidação no banco principal. */
  eventQueue: EventQueueDB;
  events: EventConsolidator;
}

export function createDataLayer(db: RotinaDB = new RotinaDB(), eventQueue: EventQueueDB = new EventQueueDB(`${db.name}-eventos`)): DataLayer {
  const cipher = new FieldCipher(db);
  const xp = new XpRepository(db);
  const consent = new ConsentRepository(db);
  const energy = new EnergyRepository(db, cipher, consent);
  return {
    db,
    cipher,
    profile: new ProfileRepository(db),
    water: new WaterRepository(db),
    medication: new MedicationRepository(db, cipher),
    training: new TrainingRepository(db),
    backup: new BackupService(db, cipher),
    deletion: new DeleteService(db, eventQueue),
    nutrition: new NutritionRepository(db),
    xp,
    focus: new FocusRepository(db, xp),
    consent,
    cycle: new CycleRepository(db, cipher, consent),
    energy,
    foodCatalog: new FoodCatalogRepository(db),
    mealSchedule: new MealScheduleRepository(db),
    daySummary: new DaySummaryRepository(db),
    evolution: new EvolutionRepository(db, energy),
    eventQueue,
    events: new EventConsolidator(db, eventQueue),
  };
}
