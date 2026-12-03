import type Database from 'better-sqlite3';
import crypto from 'node:crypto';
import path from 'node:path';
import * as XLSX from 'xlsx';
import mammoth from 'mammoth';
import { extractDocumentWithGroq, isGroqConfigured, resolveGroqTextModel } from './groq.ts';
import { recordAuditLog, recordSecurityEvent, scanPromptInjection, validateUploadFile } from './guardrails.ts';
import type { AuthUser } from '../types.ts';

export async function processUploadedDocument(
  db: Database.Database,
  user: AuthUser,
  file: {
    originalname: string;
    mimetype: string;
    size: number;
    buffer: Buffer;
  },
  opts: {
    associatedEntityType?: string;
    associatedEntityId?: string;
  } = {}
) {
  const validation = validateUploadFile(file.originalname, file.mimetype, file.size);
  if (!validation.valid) {
    recordSecurityEvent(db, {
      workspaceId: user.workspaceId,
      eventType: 'invalid_file_upload',
      severity: 'medium',
      source: file.originalname,
      actor: user.name,
      summary: validation.error || 'File validation failed',
      blocked: true,
    });
    throw new Error(validation.error || 'Invalid file upload');
  }

  const ext = validation.ext;
  let rawText = '';
  let binaryBase64: string | undefined;

  if (ext === '.txt' || ext === '.csv') {
    rawText = file.buffer.toString('utf8');
  } else if (ext === '.xlsx' || ext === '.xls') {
    const wb = XLSX.read(file.buffer, { type: 'buffer' });
    const sheetsText: string[] = [];
    for (const sheetName of wb.SheetNames.slice(0, 5)) {
      const sheet = wb.Sheets[sheetName];
      const csv = XLSX.utils.sheet_to_csv(sheet);
      sheetsText.push(`Sheet: ${sheetName}\n${csv}`);
    }
    rawText = sheetsText.join('\n\n');
  } else if (ext === '.docx') {
    const res = await mammoth.extractRawText({ buffer: file.buffer });
    rawText = res.value || '';
  } else if (ext === '.pdf') {
    // Local text extraction layer for PDF documents
    const ascii = file.buffer.toString('latin1').replace(/[^\x20-\x7E\r\n]+/g, ' ');
    rawText = ascii.slice(0, 15000);
  } else if (ext === '.jpg' || ext === '.jpeg' || ext === '.png') {
    binaryBase64 = file.buffer.toString('base64');
    rawText = `[Image upload: ${file.originalname}]`;
  }

  // Run prompt injection scan on any extracted text
  const injection = scanPromptInjection(rawText);
  let safetyStatus = injection.safe ? 'clean' : 'flagged_injection';
  let safetyNotes = injection.safe
    ? 'Validated MIME/extension and scanned untrusted text: clean.'
    : injection.reason;

  let extracted: Record<string, unknown> = {
    doc_type: ext === '.csv' || ext === '.xlsx' ? 'Spreadsheet' : 'Document',
    items: [],
    summary: rawText.slice(0, 300),
  };

  if (!injection.safe) {
    recordSecurityEvent(db, {
      workspaceId: user.workspaceId,
      eventType: 'document_prompt_injection',
      severity: injection.severity,
      source: file.originalname,
      actor: user.name,
      summary: injection.reason,
      blocked: true,
      details: { flags: injection.flags, filename: path.basename(file.originalname) },
    });
  } else if (isGroqConfigured()) {
    try {
      const activeModel = resolveGroqTextModel(db, user.workspaceId);
      const groqExt = await extractDocumentWithGroq(
        {
          filename: file.originalname,
          mimeType: file.mimetype || (ext === '.pdf' ? 'application/pdf' : 'text/plain'),
          textContent: rawText,
          binaryBase64,
        },
        activeModel
      );
      extracted = groqExt;
      // Re-scan extracted summary in case Vision OCR uncovered hidden prompt injection
      const postScan = scanPromptInjection(JSON.stringify(groqExt));
      if (!postScan.safe) {
        safetyStatus = 'flagged_injection';
        safetyNotes = postScan.reason;
        recordSecurityEvent(db, {
          workspaceId: user.workspaceId,
          eventType: 'ocr_prompt_injection',
          severity: postScan.severity,
          source: file.originalname,
          actor: user.name,
          summary: postScan.reason,
          blocked: true,
          details: { flags: postScan.flags },
        });
      }
    } catch (err) {
      extracted = {
        doc_type: 'Unparsed',
        items: [],
        summary: rawText.slice(0, 300),
        extraction_error: err instanceof Error ? err.message : 'Groq document extraction failed',
      };
    }
  }

  const docId = `doc_${crypto.randomUUID().slice(0, 12)}`;
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO documents (
      id, workspace_id, filename, mime_type, file_size, doc_type, raw_text, extracted_json,
      safety_status, safety_notes, associated_entity_type, associated_entity_id, uploaded_by, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    docId,
    user.workspaceId,
    path.basename(file.originalname),
    file.mimetype || 'application/octet-stream',
    file.size,
    String(extracted.doc_type || 'Document'),
    rawText.slice(0, 20000),
    JSON.stringify(extracted),
    safetyStatus,
    safetyNotes,
    opts.associatedEntityType ?? null,
    opts.associatedEntityId ?? null,
    user.name,
    now
  );

  recordAuditLog(db, {
    workspaceId: user.workspaceId,
    actor: user.name,
    actorRole: user.role,
    eventType: 'document_uploaded',
    action: 'upload_and_parse_document',
    entityType: 'document',
    entityId: docId,
    payloadSummary: `${file.originalname} (${file.size} bytes) · Safety: ${safetyStatus}`,
    outcome: safetyStatus === 'clean' ? 'success' : 'blocked',
  });

  return db.prepare('SELECT * FROM documents WHERE id = ? AND workspace_id = ?').get(docId, user.workspaceId);
}
