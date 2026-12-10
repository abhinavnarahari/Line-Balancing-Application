import { api } from "../../lib/api";
import type { SkillRating } from "../skill-matrix/skillScale";

export interface BulletinLine {
  id?: string | number;
  sequence: number;
  operationId: string | number;
  operationCode?: string;
  operationName?: string;
  smv: number;
  machineType: string;
  /** Factory 4-level skill scale (1 in training … 4 expert). */
  skillRatingRequired: SkillRating;
  section?: string;
  predecessorIds?: string;
  isParallelizable?: boolean;
  splitAllowed?: boolean;
  splitType?: string;
  stitchType?: string;
  seamType?: string;
  attachmentType?: string;
  wipThreshold?: number;
  notes?: string;
}

export type BulletinStatus = "DRAFT" | "UNDER_REVIEW" | "APPROVED" | "RELEASED" | "PUBLISHED" | "ARCHIVED" | "OBSOLETE";

/** Mirrors backend change control: only DRAFT / UNDER_REVIEW bulletins can be edited; others need a revision. */
export const isBulletinEditable = (status?: BulletinStatus | string) =>
  status === "DRAFT" || status === "UNDER_REVIEW";

/** Mirrors the backend's allowed status changes (OperationBulletinService.TRANSITIONS). */
export const BULLETIN_TRANSITIONS: Record<BulletinStatus, BulletinStatus[]> = {
  DRAFT: ["UNDER_REVIEW", "APPROVED", "ARCHIVED"],
  UNDER_REVIEW: ["DRAFT", "APPROVED", "ARCHIVED"],
  APPROVED: ["RELEASED", "PUBLISHED", "DRAFT", "ARCHIVED"],
  RELEASED: ["PUBLISHED", "ARCHIVED", "OBSOLETE"],
  PUBLISHED: ["RELEASED", "ARCHIVED", "OBSOLETE"],
  ARCHIVED: [],
  OBSOLETE: [],
};

/** The current status first, then the statuses it can move to. */
export const bulletinStatusChoices = (status: BulletinStatus): BulletinStatus[] =>
  [status, ...(BULLETIN_TRANSITIONS[status] ?? [])];

export interface BulletinStyleSummary {
  id: string | number;
  styleNo: string;
  buyer?: string | null;
}

export interface OperationBulletin {
  id?: string | number;
  bulletinCode: string;
  name: string;
  description?: string;
  styles?: BulletinStyleSummary[];
  version: number;
  revisionNumber?: number;
  /** Optimistic-lock token from the server; send it back on update. */
  rowVersion?: number;
  parentBulletinId?: string | number;
  status: BulletinStatus;
  approvedBy?: string;
  approvedAt?: string;
  releasedBy?: string;
  releasedAt?: string;
  effectiveFrom?: string;
  effectiveTo?: string;
  lines: BulletinLine[];
  totalSmv?: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface CreateBulletinDTO {
  bulletinCode: string;
  name: string;
  description?: string;
  version?: number;
  revisionNumber?: number;
  /** Optimistic-lock token from the server; send it back on update. */
  rowVersion?: number;
  parentBulletinId?: string | number;
  status?: BulletinStatus;
  effectiveFrom?: string;
  effectiveTo?: string;
  styleIds: (string | number)[];
  lines: {
    sequence: number;
    operationId: string | number;
    smv: number;
    machineType?: string;
    skillRatingRequired?: number;
    section?: string;
    predecessorIds?: string;
    isParallelizable?: boolean;
    splitAllowed?: boolean;
    splitType?: string;
    stitchType?: string;
    seamType?: string;
    attachmentType?: string;
    wipThreshold?: number;
    notes?: string;
  }[];
}

export const bulletinsApi = {
  getBulletins: async (): Promise<OperationBulletin[]> => {
    return await api.get("/operation-bulletins");
  },

  getBulletinById: async (id: string | number): Promise<OperationBulletin> => {
    return await api.get(`/operation-bulletins/${id}`);
  },

  createBulletin: async (data: CreateBulletinDTO): Promise<OperationBulletin> => {
    return await api.post("/operation-bulletins", data);
  },

  updateBulletin: async (id: string | number, data: Partial<CreateBulletinDTO>): Promise<OperationBulletin> => {
    return await api.put(`/operation-bulletins/${id}`, data);
  },

  deleteBulletin: async (id: string | number): Promise<void> => {
    return await api.delete(`/operation-bulletins/${id}`);
  },

  createRevision: async (id: string | number): Promise<OperationBulletin> => {
    return await api.post(`/operation-bulletins/${id}/revisions`, {});
  },

  cloneBulletin: async (id: string | number, newCode?: string, newName?: string): Promise<OperationBulletin> => {
    const params = new URLSearchParams();
    if (newCode) params.append("newCode", newCode);
    if (newName) params.append("newName", newName);
    const queryString = params.toString() ? `?${params.toString()}` : "";
    return await api.post(`/operation-bulletins/${id}/clone${queryString}`, {});
  },

  updateStatus: async (id: string | number, status: BulletinStatus, user?: string): Promise<OperationBulletin> => {
    const params = new URLSearchParams();
    params.append("status", status);
    if (user) params.append("user", user);
    return await api.patch(`/operation-bulletins/${id}/status?${params.toString()}`, {});
  }
};
