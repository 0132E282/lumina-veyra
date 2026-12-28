// Editor adapter contract (TASK-017). Types only: no OpenCut code is vendored because the
// TASK-015 native gate has not passed. Persistence rules mirror desktop/crates/core/src/projects.rs.

export const SUPPORTED_DOCUMENT_SCHEMA_VERSION = 1;

export interface EditorDocument {
  engineId: string;
  engineVersion: string;
  schemaVersion: number;
  /** Opaque editor-owned JSON; the single source of truth for the timeline. */
  documentJson: string;
  assetIds: string[];
}

export interface EditorAdapter {
  readonly engineId: string;
  readonly engineVersion: string;
  /** Throws when document.schemaVersion is newer than SUPPORTED_DOCUMENT_SCHEMA_VERSION. */
  load(document: EditorDocument): void;
  serialize(): EditorDocument;
  /** Resolves a project asset id to a URL the webview may load; never a raw filesystem path from the UI. */
  resolveAsset(assetId: string): Promise<string>;
}

export function assertSchemaSupported(document: EditorDocument): void {
  if (document.schemaVersion > SUPPORTED_DOCUMENT_SCHEMA_VERSION || document.schemaVersion < 1) {
    throw new Error("Phiên bản project mới hơn bản ứng dụng này hỗ trợ.");
  }
}
