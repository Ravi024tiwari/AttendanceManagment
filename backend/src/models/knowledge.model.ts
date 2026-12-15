import {
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  vector,
} from "drizzle-orm/pg-core";
import { academicSessions } from "./academic.model.js";
import {
  documentProcessingStatusEnum,
  knowledgeCategoryEnum,
  knowledgeDocumentStatusEnum,
  knowledgeVisibilityEnum,
  storageProviderEnum,
} from "./enums.model.js";
import { schoolMembers, schools } from "./school.model.js";

/**
 * KnowledgeDocument (tenant-owned logical policy/guideline document).
 */
export const knowledgeDocuments = pgTable(
  "knowledge_documents",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "cascade" }),
    academicSessionId: uuid("academic_session_id").references(
      () => academicSessions.id,
      { onDelete: "set null" },
    ),
    title: text("title").notNull(),
    category: knowledgeCategoryEnum("category")
      .notNull()
      .default("ATTENDANCE_POLICY"),
    uploadedBy: uuid("uploaded_by")
      .notNull()
      .references(() => schoolMembers.id, { onDelete: "restrict" }),
    visibility: knowledgeVisibilityEnum("visibility")
      .notNull()
      .default("SCHOOL_MEMBERS"),
    status: knowledgeDocumentStatusEnum("status").notNull().default("ACTIVE"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("knowledge_documents_school_status_idx").on(
      table.schoolId,
      table.status,
    ),
  ],
);

/**
 *DocumentVersion (versioned PDF metadata stored in local/Neon private bucket).
 */
export const documentVersions = pgTable(
  "document_versions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    documentId: uuid("document_id")
      .notNull()
      .references(() => knowledgeDocuments.id, { onDelete: "cascade" }),
    versionNumber: integer("version_number").notNull(),
    fileName: text("file_name").notNull(),
    storageProvider: storageProviderEnum("storage_provider")
      .notNull()
      .default("local"),
    storageKey: text("storage_key").notNull(),
    mimeType: text("mime_type").notNull(),
    fileSize: integer("file_size").notNull(),
    checksum: text("checksum").notNull(),
    processingStatus: documentProcessingStatusEnum("processing_status")
      .notNull()
      .default("UPLOADED"),
    errorMessage: text("error_message"),
    effectiveFrom: date("effective_from", { mode: "string" }),
    isPublished: boolean("is_published").notNull().default(false),
    uploadedBy: uuid("uploaded_by")
      .notNull()
      .references(() => schoolMembers.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("document_versions_doc_version_unique").on(
      table.documentId,
      table.versionNumber,
    ),
    index("document_versions_status_idx").on(table.processingStatus),
  ],
);

/**
 * DocumentChunk (768-dim pgvector embeddings for policy RAG; never student attendance).
 */
export const documentChunks = pgTable(
  "document_chunks",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "cascade" }),
    documentVersionId: uuid("document_version_id")
      .notNull()
      .references(() => documentVersions.id, { onDelete: "cascade" }),
    chunkIndex: integer("chunk_index").notNull(),
    content: text("content").notNull(),
    embedding: vector("embedding", { dimensions: 768 }).notNull(),
    embeddingModel: text("embedding_model").notNull(),
    pageNumber: integer("page_number"),
    sectionHeading: text("section_heading"),
    tokenCount: integer("token_count"),
    metadata: jsonb("metadata")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("document_chunks_version_index_unique").on(
      table.documentVersionId,
      table.chunkIndex,
    ),
    index("document_chunks_school_version_idx").on(
      table.schoolId,
      table.documentVersionId,
    ),
    index("document_chunks_embedding_hnsw_idx").using(
      "hnsw",
      table.embedding.op("vector_cosine_ops"),
    ),
  ],
);
