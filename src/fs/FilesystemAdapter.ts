import { FSWatcher, promises as defaultFs, watch as fsWatch } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Constructor, Decoration, propMetadata } from "@decaf-ts/decoration";
import { Model } from "@decaf-ts/decorator-validation";
import {
  ConflictError,
  NotFoundError,
  onCreate,
  onCreateUpdate,
  OperationKeys,
  PrimaryKeyType,
} from "@decaf-ts/db-decorators";
import { Dispatch } from "../persistence/Dispatch";
import {
  CONDITIONAL_UPDATE_GUARD,
  ConditionalUpdateGuard,
  PersistenceKeys,
} from "../persistence/constants";
import {
  ContextualArgs,
  MaybeContextualArg,
} from "../utils/ContextualLoggedClass";
import { createdByOnRamCreateUpdate, RamAdapter } from "../ram";
import type { RamContext, RawRamQuery } from "../ram/types";
import type { IndexMetadata } from "../repository/types";
import {
  deserializeId,
  encodeId,
  ensureDir,
  fileExists,
  JsonSpacing,
  readDirSafe,
  readJsonFile,
  removeFile,
  SerializedId,
  serializeId,
  writeJsonAtomic,
} from "./helpers";
import { FilesystemMultiLock } from "./locks/FilesystemMultiLock";
import { FsDispatch } from "./FsDispatch";
import { FsIndexStore, IndexDescriptor, toIndexFileName } from "./indexStore";
import type { FilesystemConfig, FilesystemHydrationInfo } from "./types";
import { Adapter } from "../persistence/Adapter";

type StoredRecord = {
  id: SerializedId;
  record: Record<string, any>;
};

/**
 * @description Persistence adapter that stores and retrieves model records on the local filesystem.
 * @summary Persistence adapter that stores and retrieves model records on the local filesystem.
 */
export class FilesystemAdapter extends RamAdapter {
  private readonly rootDir: string;
  private readonly dbPath: string;
  private readonly fs: typeof defaultFs;
  private readonly jsonSpacing?: JsonSpacing;
  private readonly onHydrated?: (info: FilesystemHydrationInfo) => void;
  private readonly indexStore: FsIndexStore;
  private readonly pkColumnCache = new WeakMap<Constructor<Model>, string>();
  private readonly indexDescriptorCache = new WeakMap<
    Constructor<Model>,
    IndexDescriptor[]
  >();
  private readonly tableWatchers = new Map<string, FSWatcher>();
  private rootWatcher?: FSWatcher;
  private watching = false;
  /** bumped by stopWatching(), so a start racing a stop gives up */
  private watchGeneration = 0;
  private ready = false;
  private readonly watchDebounceMs: number;
  private readonly watchEnabled: boolean;
  private readonly pendingObserverRefresh = new Map<
    string,
    { timer: NodeJS.Timeout; event: OperationKeys; id: PrimaryKeyType }
  >();

  constructor(
    conf: FilesystemConfig = {} as FilesystemConfig,
    alias: string = "fs"
  ) {
    const fsImpl = conf.fs ?? defaultFs;
    const aliasName = alias || "fs";
    const rootDir = conf.rootDir ?? path.join(tmpdir(), "decaf-fs-adapter");
    const dbPath = path.join(rootDir, aliasName);
    const lockDir = conf.lockDir ?? path.join(dbPath, "locks");
    const lock = conf.lock ?? new FilesystemMultiLock(lockDir, fsImpl);
    const normalizedConfig: FilesystemConfig = Object.assign({}, conf, {
      fs: fsImpl,
      rootDir,
      lockDir,
      lock,
    });
    super(normalizedConfig, alias);
    this.fs = fsImpl;
    this.jsonSpacing = conf.jsonSpacing;
    this.onHydrated = conf.onHydrated;
    this.rootDir = rootDir;
    this.dbPath = dbPath;
    this.indexStore = new FsIndexStore(
      this.fs,
      (tableName) => this.indexesPath(tableName),
      this.jsonSpacing
    );
    this.watchDebounceMs = conf.watchDebounceMs ?? 50;
    this.watchEnabled = conf.watch !== false;
  }

  override async initialize(...args: MaybeContextualArg<any>): Promise<void> {
    const { ctxArgs } = (
      await this.logCtx(args, PersistenceKeys.INITIALIZATION, true)
    ).for(this.initialize);
    await super.initialize(...ctxArgs);
    await this.initializeFromDisk();
    await this.ensureWatching();
    this.ready = true;
  }

  /**
   * @description Shuts the adapter down
   * @summary Runs the base shutdown (closing the event dispatch) and stops the
   * filesystem watchers and their pending refreshes. {@link initialize} resumes
   * watching.
   * @param {...MaybeContextualArg} args - Contextual shutdown arguments
   * @return {Promise<void>} Resolves once the adapter is shut down
   */
  override async shutdown(...args: MaybeContextualArg<any>): Promise<void> {
    await super.shutdown(...args);
    this.stopWatching();
  }

  public getFs(): typeof defaultFs {
    return this.fs;
  }

  public getStoragePath(): string {
    return this.dbPath;
  }

  public getTablePath(tableName: string): string {
    return this.tablePath(tableName);
  }

  public getIndexesPath(tableName: string): string {
    return this.indexesPath(tableName);
  }

  protected override Dispatch(): Dispatch<FilesystemAdapter> {
    return new FsDispatch();
  }

  private async initializeFromDisk(): Promise<void> {
    await ensureDir(this.fs, this.dbPath);
    const tables = await readDirSafe(this.fs, this.dbPath);
    for (const entry of tables) {
      if (!entry.isDirectory()) continue;
      const tableName = entry.name;
      const tableDir = path.join(this.dbPath, tableName);
      const map = this.client.get(tableName) ?? new Map();
      this.client.set(tableName, map);
      const rows = await readDirSafe(this.fs, tableDir);
      let hydrated = 0;
      for (const row of rows) {
        if (row.isDirectory()) continue;
        if (!row.name.endsWith(".json")) continue;
        const payload = await readJsonFile<StoredRecord>(
          this.fs,
          path.join(tableDir, row.name)
        );
        if (!payload) continue;
        map.set(deserializeId(payload.id), payload.record);
        hydrated += 1;
      }
      if (hydrated) {
        this.onHydrated?.({ table: tableName, records: hydrated });
      }
    }
  }

  public async ensureWatching(): Promise<void> {
    if (!this.watchEnabled || this.watching) return;
    const generation = this.watchGeneration;
    await this.ensureReady();
    // stopped (e.g. shut down) meanwhile, or started by a concurrent call
    if (generation !== this.watchGeneration || this.watching) return;
    this.watching = true;
    this.startRootWatcher();
    const tables = await readDirSafe(this.fs, this.dbPath);
    for (const entry of tables) {
      if (!entry.isDirectory()) continue;
      await this.watchTable(entry.name);
    }
  }

  public stopWatching(): void {
    this.watchGeneration++;
    if (!this.watching) return;
    this.watching = false;
    this.rootWatcher?.close();
    this.rootWatcher = undefined;
    for (const watcher of this.tableWatchers.values()) {
      watcher.close();
    }
    this.tableWatchers.clear();
    this.clearPendingObserverRefresh();
  }

  private async ensureReady() {
    await this.ready;
  }

  private startRootWatcher(): void {
    if (this.rootWatcher) return;
    this.rootWatcher = fsWatch(
      this.dbPath,
      { persistent: false },
      (event, filename) => void this.handleRootEvent(event, filename)
    );
    this.rootWatcher.on("error", (error) =>
      this.log
        .for(this.startRootWatcher)
        .error(`Filesystem root watcher error: ${error}`)
    );
  }

  private async handleRootEvent(
    event: string,
    filename?: string | Buffer | null
  ): Promise<void> {
    if (event !== "rename") return;
    const tableName = this.normalizeFilename(filename);
    if (!tableName) return;
    const tableDir = this.tablePath(tableName);
    if (await this.directoryExists(tableDir)) {
      await this.watchTable(tableName);
    } else {
      this.unwatchTable(tableName);
    }
  }

  private normalizeFilename(
    filename?: string | Buffer | null
  ): string | undefined {
    if (!filename) return undefined;
    return typeof filename === "string" ? filename : filename.toString("utf8");
  }

  private scheduleObserverRefresh(
    tableName: string,
    event: OperationKeys,
    id: PrimaryKeyType
  ): void {
    if (!this.dispatch) return;
    const pending = this.pendingObserverRefresh.get(tableName);
    if (pending) {
      clearTimeout(pending.timer);
      pending.event = event;
      pending.id = id;
      pending.timer = setTimeout(
        () => this.flushObserverRefresh(tableName),
        this.watchDebounceMs
      );
      return;
    }
    const timer = setTimeout(
      () => this.flushObserverRefresh(tableName),
      this.watchDebounceMs
    );
    this.pendingObserverRefresh.set(tableName, { timer, event, id });
  }

  private flushObserverRefresh(tableName: string): void {
    const pending = this.pendingObserverRefresh.get(tableName);
    if (!pending) return;
    this.pendingObserverRefresh.delete(tableName);
    const { event, id } = pending;
    const { ctxArgs } = this.logCtx([], this.flushObserverRefresh);
    this.refresh(tableName, event, id, ...ctxArgs).catch((error: unknown) =>
      this.log
        .for(this.flushObserverRefresh)
        .error(`Failed to refresh observers for ${tableName}: ${error}`)
    );
  }

  private clearPendingObserverRefresh(tableName?: string): void {
    if (tableName) {
      const pending = this.pendingObserverRefresh.get(tableName);
      if (!pending) return;
      clearTimeout(pending.timer);
      this.pendingObserverRefresh.delete(tableName);
      return;
    }
    for (const pending of this.pendingObserverRefresh.values()) {
      clearTimeout(pending.timer);
    }
    this.pendingObserverRefresh.clear();
  }

  private async watchTable(tableName: string): Promise<void> {
    if (!this.watching) return;
    if (this.tableWatchers.has(tableName)) return;
    const tableDir = this.tablePath(tableName);
    if (!(await this.directoryExists(tableDir))) return;
    const watcher = fsWatch(
      tableDir,
      { persistent: false },
      (event, filename) =>
        void this.handleTableEvent(tableName, event, filename)
    );
    watcher.on("error", (error) =>
      this.log
        .for(this.watchTable)
        .error(`Watcher error for ${tableName}: ${error}`)
    );
    this.tableWatchers.set(tableName, watcher);
  }

  private unwatchTable(tableName: string): void {
    const watcher = this.tableWatchers.get(tableName);
    if (watcher) {
      watcher.close();
      this.tableWatchers.delete(tableName);
    }
    this.client.delete(tableName);
  }

  private async handleTableEvent(
    tableName: string,
    event: string,
    filename?: string | Buffer | null
  ): Promise<void> {
    const fileName = this.normalizeFilename(filename);
    if (!fileName || !fileName.endsWith(".json")) return;
    if (fileName === "indexes" || fileName.startsWith("indexes")) return;
    const targetPath = path.join(this.tablePath(tableName), fileName);
    if (!(await fileExists(this.fs, targetPath))) {
      const removedId = this.removeRecordFromMap(tableName, fileName);
      if (removedId !== undefined) {
        this.scheduleObserverRefresh(
          tableName,
          OperationKeys.DELETE,
          removedId
        );
      }
      return;
    }
    const payload = await readJsonFile<StoredRecord>(this.fs, targetPath);
    if (!payload) return;
    const id = deserializeId(payload.id);
    const refreshEvent = this.applyRecord(tableName, payload);
    this.scheduleObserverRefresh(tableName, refreshEvent, id);
  }

  private removeRecordFromMap(
    tableName: string,
    fileName: string
  ): PrimaryKeyType | undefined {
    const table = this.client.get(tableName);
    if (!table) return;
    const encoded = fileName.replace(/\.json$/, "");
    for (const key of table.keys()) {
      const candidate = key as PrimaryKeyType;
      if (encodeId(candidate) === encoded) {
        table.delete(candidate);
        return candidate;
      }
    }
    return undefined;
  }

  private applyRecord(tableName: string, payload: StoredRecord): OperationKeys {
    const map =
      this.client.get(tableName) ??
      new Map<PrimaryKeyType, Record<string, any>>();
    const id = deserializeId(payload.id);
    const existed = map.has(id);
    map.set(id, payload.record);
    this.client.set(tableName, map);
    return existed ? OperationKeys.UPDATE : OperationKeys.CREATE;
  }

  private async hydrateTable(tableName: string): Promise<void> {
    const tableDir = this.tablePath(tableName);
    if (!(await this.directoryExists(tableDir))) return;
    const map = new Map<PrimaryKeyType, Record<string, any>>();
    const rows = await readDirSafe(this.fs, tableDir);
    for (const row of rows) {
      if (row.isDirectory()) continue;
      if (!row.name.endsWith(".json")) continue;
      const payload = await readJsonFile<StoredRecord>(
        this.fs,
        path.join(tableDir, row.name)
      );
      if (!payload) continue;
      map.set(deserializeId(payload.id), payload.record);
    }
    this.client.set(tableName, map);
  }

  private async directoryExists(dir: string): Promise<boolean> {
    try {
      const stats = await this.fs.stat(dir);
      return stats.isDirectory();
    } catch {
      return false;
    }
  }

  private tablePath(tableName: string) {
    return path.join(this.dbPath, tableName);
  }

  private recordPath(tableName: string, id: PrimaryKeyType) {
    return path.join(this.tablePath(tableName), `${encodeId(id)}.json`);
  }

  private indexesPath(tableName: string) {
    return path.join(this.tablePath(tableName), "indexes");
  }

  private async writeRecord(
    tableName: string,
    id: PrimaryKeyType,
    record: Record<string, any>
  ) {
    const tableDir = this.tablePath(tableName);
    await ensureDir(this.fs, tableDir);
    await ensureDir(this.fs, this.indexesPath(tableName));
    const payload: StoredRecord = {
      id: serializeId(id),
      record,
    };
    const filePath = this.recordPath(tableName, id);
    await writeJsonAtomic(this.fs, filePath, payload, this.jsonSpacing);
  }

  private async removeRecord(tableName: string, id: PrimaryKeyType) {
    const filePath = this.recordPath(tableName, id);
    await removeFile(this.fs, filePath);
  }

  private async syncIndexesForWrite<M extends Model>(
    clazz: Constructor<M>,
    tableName: string,
    id: PrimaryKeyType,
    record: Record<string, any>,
    previous?: Record<string, any>
  ) {
    const descriptors = this.getIndexDescriptors(clazz);
    if (!descriptors.length) return;
    await this.indexStore.upsert(
      tableName,
      descriptors,
      id,
      this.buildIndexSource(clazz, record, id),
      previous ? this.buildIndexSource(clazz, previous, id) : undefined
    );
  }

  private async removeIndexesForRecord<M extends Model>(
    clazz: Constructor<M>,
    tableName: string,
    id: PrimaryKeyType,
    record?: Record<string, any>
  ) {
    const descriptors = this.getIndexDescriptors(clazz);
    if (!descriptors.length) return;
    await this.indexStore.remove(
      tableName,
      descriptors,
      id,
      record ? this.buildIndexSource(clazz, record, id) : undefined
    );
  }

  private getIndexDescriptors<M extends Model>(
    clazz: Constructor<M>
  ): IndexDescriptor[] {
    const cached = this.indexDescriptorCache.get(clazz as Constructor<Model>);
    if (cached) return cached;
    const indexes = Model.indexes(clazz) || {};
    const tableName = Model.tableName(clazz);
    const descriptors: IndexDescriptor[] = [];
    Object.entries(indexes).forEach(([property, metadata]) => {
      // Model.indexes() keys the property's own index as `index` and each
      // composite variant as `index_<compositions>`
      const variants = Object.entries(metadata || {}).filter(
        ([key]) =>
          key === PersistenceKeys.INDEX ||
          key.startsWith(`${PersistenceKeys.INDEX}_`)
      );
      variants.forEach(([, variantMeta]) => {
        const rawMeta = variantMeta as Record<string, any> | undefined;
        if (!rawMeta) return;
        const flattened = this.collectIndexMetadata(property, rawMeta);
        flattened.forEach(({ property: targetProp, meta }) => {
          const columns = this.buildColumns(
            clazz,
            targetProp,
            meta.compositions
          );
          const baseName =
            meta.name ||
            [tableName, targetProp, ...(meta.compositions ?? [])].join("_");
          descriptors.push({
            name: baseName,
            fileName: toIndexFileName(baseName),
            columns,
            directions: meta.directions,
          });
        });
      });
    });
    this.indexDescriptorCache.set(clazz as Constructor<Model>, descriptors);
    return descriptors;
  }

  private collectIndexMetadata(
    property: string,
    raw?: Record<string, any>
  ): Array<{ property: string; meta: IndexMetadata }> {
    if (!raw) return [];
    const entries: Array<{ property: string; meta: IndexMetadata }> = [];
    const directMeta = this.asIndexMetadata(raw);
    if (directMeta) {
      entries.push({ property, meta: directMeta });
    }
    Object.entries(raw).forEach(([key, value]) => {
      if (
        ["directions", "compositions", "name"].includes(key) ||
        value === undefined ||
        value === null
      ) {
        return;
      }
      if (typeof value === "object") {
        entries.push(
          ...this.collectIndexMetadata(key, value as Record<string, any>)
        );
      }
    });
    return entries;
  }

  private asIndexMetadata(raw: Record<string, any>): IndexMetadata | undefined {
    const hasMeta =
      Object.prototype.hasOwnProperty.call(raw, "directions") ||
      Object.prototype.hasOwnProperty.call(raw, "compositions") ||
      Object.prototype.hasOwnProperty.call(raw, "name");
    if (!hasMeta) return undefined;
    const { directions, compositions, name } = raw;
    return {
      directions: directions as IndexMetadata["directions"],
      compositions: compositions as IndexMetadata["compositions"],
      name: name as IndexMetadata["name"],
    };
  }

  private buildColumns<M extends Model>(
    clazz: Constructor<M>,
    property: string,
    compositions?: readonly string[]
  ): string[] {
    const main = this.columnNameOrFallback<M>(clazz, property);
    const extras = (compositions ?? []).map((comp) =>
      this.columnNameOrFallback<M>(clazz, comp)
    );
    return [main, ...extras];
  }

  private columnNameOrFallback<M extends Model>(
    clazz: Constructor<M>,
    property: string
  ): string {
    try {
      return Model.columnName(clazz, property as keyof M);
    } catch {
      return property;
    }
  }

  private getPkColumn<M extends Model>(clazz: Constructor<M>): string {
    const cached = this.pkColumnCache.get(clazz as Constructor<Model>);
    if (cached) return cached;
    const pkProp = Model.pk(clazz) as keyof M;
    const column = this.columnNameOrFallback<M>(clazz, String(pkProp));
    this.pkColumnCache.set(clazz as Constructor<Model>, column);
    return column;
  }

  private buildIndexSource<M extends Model>(
    clazz: Constructor<M>,
    record: Record<string, any>,
    id: PrimaryKeyType
  ): Record<string, any> {
    const pkColumn = this.getPkColumn(clazz);
    if (!pkColumn || pkColumn in record) return record;
    return Object.assign({}, record, { [pkColumn]: id });
  }

  override async create<M extends Model>(
    clazz: Constructor<M>,
    id: PrimaryKeyType,
    model: Record<string, any>,
    ...args: ContextualArgs<RamContext>
  ): Promise<Record<string, any>> {
    await this.ensureReady();
    const tableName = Model.tableName(clazz);
    const record = await super.create(clazz, id, model, ...args);
    await this.writeRecord(tableName, id, record);
    await this.syncIndexesForWrite(clazz, tableName, id, record);
    return record;
  }

  override async read<M extends Model>(
    clazz: Constructor<M>,
    id: PrimaryKeyType,
    ...args: ContextualArgs<RamContext>
  ): Promise<Record<string, any>> {
    await this.ensureReady();
    return super.read(clazz, id, ...args);
  }

  /**
   * @description Updates an existing record in the filesystem-backed store
   * @summary Updates a record with the specified ID in the given table. When the operation context carries a
   * `CONDITIONAL_UPDATE_GUARD`, the update takes an atomic guarded path: it acquires the per-table lock, reads the
   * authoritative stored record from disk, evaluates the guard, writes the new record to disk, refreshes the in-memory
   * table entry and synchronizes indexes using the previously stored record. A missing record raises a `NotFoundError`
   * and a rejected guard raises a `ConflictError` without modifying disk or memory; the lock is always released in a
   * `finally` block. When no guard is present, the unguarded path delegates to {@link RamAdapter.update} and then
   * persists the updated record and indexes.
   * @template M - The model type being updated
   * @param {Constructor<M>} clazz - The model constructor whose table holds the record
   * @param {PrimaryKeyType} id - The unique identifier of the record to update
   * @param {Record<string, any>} model - The new record data
   * @param {...ContextualArgs<RamContext>} args - Contextual arguments; the context may carry a `CONDITIONAL_UPDATE_GUARD` predicate
   * @return {Promise<Record<string, any>>} A promise that resolves to the updated record
   * @throws {NotFoundError} If the stored record does not exist on disk during a guarded update
   * @throws {ConflictError} If a conditional update guard is present and returns `false` for the stored record
   * @mermaid
   * sequenceDiagram
   *   autonumber
   *   participant Caller
   *   participant FsAdapter as FilesystemAdapter
   *   participant Disk as Filesystem
   *   participant Memory as In-Memory Table
   *
   *   Caller->>FsAdapter: update(clazz, id, model, ...args)
   *   FsAdapter->>FsAdapter: ensureReady()
   *   alt Guard present
   *     FsAdapter->>FsAdapter: lock.acquire(tableName)
   *     FsAdapter->>Disk: readFile(recordPath)
   *     alt Record missing (ENOENT)
   *       FsAdapter-->>Caller: throw NotFoundError
   *     else Record found
   *       FsAdapter->>FsAdapter: guard(stored)
   *       alt Guard returns false
   *         FsAdapter-->>Caller: throw ConflictError
   *       else Guard allows update
   *         FsAdapter->>Disk: writeRecord(model)
   *         FsAdapter->>Memory: set(id, model)
   *         FsAdapter->>Disk: syncIndexesForWrite(previous: stored)
   *         FsAdapter-->>Caller: model
   *       end
   *     end
   *     FsAdapter->>FsAdapter: lock.release(tableName) in finally
   *   else Unguarded path
   *     FsAdapter->>FsAdapter: super.update(clazz, id, model, ...args)
   *     FsAdapter->>Disk: writeRecord(record)
   *     FsAdapter->>Disk: syncIndexesForWrite(previous: memory record)
   *     FsAdapter-->>Caller: record
   *   end
   */
  override async update<M extends Model>(
    clazz: Constructor<M>,
    id: PrimaryKeyType,
    model: Record<string, any>,
    ...args: ContextualArgs<RamContext>
  ): Promise<Record<string, any>> {
    await this.ensureReady();
    const { log, ctx } = this.logCtx(args, this.update);
    const tableName = Model.tableName(clazz);
    const guard = (ctx as any)?.getOrUndefined?.(
      CONDITIONAL_UPDATE_GUARD
    ) as ConditionalUpdateGuard | undefined;
    if (guard) {
      log.debug(
        `conditionally updating record in table ${tableName} with id ${id}`
      );
      await this.lock.acquire(tableName);
      try {
        const filePath = this.recordPath(tableName, id);
        let stored: Record<string, any>;
        try {
          const raw = await this.fs.readFile(filePath, "utf8");
          stored = (JSON.parse(raw) as StoredRecord).record;
        } catch (e: any) {
          if (e?.code === "ENOENT")
            throw new NotFoundError(
              `Record with id ${id} not found in table ${tableName}`
            );
          throw e;
        }
        if (!guard(stored))
          throw new ConflictError(
            `Conditional update failed for record with id ${id} in table ${tableName}`
          );
        await this.writeRecord(tableName, id, model);
        let table = this.client.get(tableName);
        if (!table) {
          table = new Map();
          this.client.set(tableName, table);
        }
        table.set(id as any, model);
        await this.syncIndexesForWrite(
          clazz,
          tableName,
          id,
          model,
          stored
        );
        return model;
      } finally {
        this.lock.release(tableName);
      }
    }
    const previous = this.client.get(tableName)?.get(id as any);
    const record = await super.update(clazz, id, model, ...args);
    await this.writeRecord(tableName, id, record);
    await this.syncIndexesForWrite(clazz, tableName, id, record, previous);
    return record;
  }

  override async delete<M extends Model>(
    clazz: Constructor<M>,
    id: PrimaryKeyType,
    ...args: ContextualArgs<RamContext>
  ): Promise<Record<string, any>> {
    await this.ensureReady();
    const tableName = Model.tableName(clazz);
    const record = await super.delete(clazz, id, ...args);
    await this.removeRecord(tableName, id);
    await this.removeIndexesForRecord(clazz, tableName, id, record);
    return record;
  }

  override async raw<R, D extends boolean>(
    rawInput: RawRamQuery<any>,
    docsOnly: D = true as D,
    ...args: ContextualArgs<RamContext>
  ) {
    await this.ensureReady();
    return super.raw<R, D>(rawInput, docsOnly, ...args);
  }

  static override decoration() {
    const createdByKey = PersistenceKeys.CREATED_BY;
    const updatedByKey = PersistenceKeys.UPDATED_BY;
    Decoration.flavouredAs("fs")
      .for(createdByKey)
      .define(
        onCreate(createdByOnRamCreateUpdate),
        propMetadata(createdByKey, {})
      )
      .apply();
    Decoration.flavouredAs("fs")
      .for(updatedByKey)
      .define(
        onCreateUpdate(createdByOnRamCreateUpdate),
        propMetadata(updatedByKey, {})
      )
      .apply();
  }
}

FilesystemAdapter.decoration();
Adapter.setCurrent("fs");
