export const POS_FIREBASE_PROJECT = 'cryptic-form-279508';
export const POS_FIRESTORE_DATABASE = 'ai-studio-fe1fa3f9-6c42-491a-9794-17c6c0726ae3';

type FirebaseEnvironment = {NODE_ENV?: string; FIRESTORE_EMULATOR_HOST?: string};
export function assertPosFirestoreTarget(env: FirebaseEnvironment, projectId: string, databaseId: string) {
  if (env.FIRESTORE_EMULATOR_HOST !== undefined) {
    if (env.NODE_ENV === 'production' ||
        !/^(127\.0\.0\.1|localhost):[1-9]\d{0,4}$/.test(env.FIRESTORE_EMULATOR_HOST) ||
        !projectId.startsWith('demo-') || databaseId !== '(default)') {
      throw Error('POS emulator requires a loopback demo project and default emulator database.');
    }
    return;
  }
  if (projectId !== POS_FIREBASE_PROJECT || databaseId !== POS_FIRESTORE_DATABASE) {
    throw Error('POS Firestore target must be the approved named database.');
  }
}
