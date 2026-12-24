// Zero-Firebase document database interface types for legacy repository compatibility.
// Authoritative production storage is Supabase Postgres (supabase-runtime/).

export interface BackendApp {
  name: string;
  options: { projectId?: string; [key: string]: unknown };
}

export interface DocumentSnapshot {
  id: string;
  exists: boolean;
  data(): any;
  get(fieldPath: string): any;
  ref: DocumentReference;
}

export interface QueryDocumentSnapshot extends DocumentSnapshot {
  data(): any;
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
  set(data: any, options?: { merge?: boolean }): Promise<unknown>;
  update(data: any): Promise<unknown>;
  create(data: any): Promise<unknown>;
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
  add(data: any): Promise<DocumentReference>;
}

export interface Transaction {
  get(ref: DocumentReference | Query): Promise<DocumentSnapshot & QuerySnapshot>;
  get(ref: DocumentReference | Query, options?: unknown): Promise<DocumentSnapshot & QuerySnapshot>;
  getAll(...refs: DocumentReference[]): Promise<DocumentSnapshot[]>;
  set(ref: DocumentReference, data: any, options?: { merge?: boolean }): Transaction;
  update(ref: DocumentReference, data: any): Transaction;
  create(ref: DocumentReference, data: any): Transaction;
  delete(ref: DocumentReference): Transaction;
}

export interface BackendDatabase {
  databaseId: string;
  collection(name: string): CollectionReference;
  doc(path: string): DocumentReference;
  runTransaction<T>(fn: (tx: Transaction) => Promise<T>, options?: unknown): Promise<T>;
  getAll(...refs: DocumentReference[]): Promise<DocumentSnapshot[]>;
  recursiveDelete(ref: DocumentReference | CollectionReference): Promise<void>;
  terminate(): Promise<void>;
}

export type { BackendDatabase as Firestore, BackendApp as App };
