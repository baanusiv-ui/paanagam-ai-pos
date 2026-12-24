// Zero-Firebase document database interface types for legacy repository compatibility.
// Authoritative production storage is Supabase Postgres (supabase-runtime/).

export interface BackendApp {
  name: string;
}

export interface DocumentSnapshot {
  id: string;
  exists: boolean;
  data(): Record<string, unknown> | undefined;
  ref: DocumentReference;
}

export interface QueryDocumentSnapshot extends DocumentSnapshot {
  data(): Record<string, unknown>;
}

export interface QuerySnapshot {
  empty: boolean;
  size: number;
  docs: QueryDocumentSnapshot[];
  forEach(callback: (doc: QueryDocumentSnapshot) => void): void;
}

export interface DocumentReference {
  id: string;
  path: string;
  get(): Promise<DocumentSnapshot>;
  set(data: Record<string, unknown>, options?: { merge?: boolean }): Promise<unknown>;
  update(data: Record<string, unknown>): Promise<unknown>;
  create(data: Record<string, unknown>): Promise<unknown>;
  delete(): Promise<unknown>;
  collection(name: string): CollectionReference;
}

export interface Query {
  where(field: string, op: string, value: unknown): Query;
  orderBy(field: string, direction?: 'asc' | 'desc'): Query;
  limit(n: number): Query;
  get(): Promise<QuerySnapshot>;
}

export interface CollectionReference extends Query {
  id: string;
  doc(id?: string): DocumentReference;
  add(data: Record<string, unknown>): Promise<DocumentReference>;
}

export interface Transaction {
  get(ref: DocumentReference | Query): Promise<DocumentSnapshot & QuerySnapshot>;
  set(ref: DocumentReference, data: Record<string, unknown>, options?: { merge?: boolean }): Transaction;
  update(ref: DocumentReference, data: Record<string, unknown>): Transaction;
  create(ref: DocumentReference, data: Record<string, unknown>): Transaction;
  delete(ref: DocumentReference): Transaction;
}

export interface BackendDatabase {
  collection(name: string): CollectionReference;
  doc(path: string): DocumentReference;
  runTransaction<T>(fn: (tx: Transaction) => Promise<T>): Promise<T>;
  getAll(...refs: DocumentReference[]): Promise<DocumentSnapshot[]>;
}

export type { BackendDatabase as Firestore, BackendApp as App };
