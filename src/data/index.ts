import { RotinaDB } from './db';
import { FieldCipher } from './field-cipher';
import { ProfileRepository } from './repositories/profile-repo';
import { WaterRepository } from './repositories/water-repo';
import { MedicationRepository } from './repositories/medication-repo';
import { TrainingRepository } from './repositories/training-repo';
import { BackupService } from './backup-service';
import { DeleteService } from './delete-service';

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
}

export function createDataLayer(db: RotinaDB = new RotinaDB()): DataLayer {
  const cipher = new FieldCipher(db);
  return {
    db,
    cipher,
    profile: new ProfileRepository(db),
    water: new WaterRepository(db),
    medication: new MedicationRepository(db, cipher),
    training: new TrainingRepository(db),
    backup: new BackupService(db, cipher),
    deletion: new DeleteService(db),
  };
}
