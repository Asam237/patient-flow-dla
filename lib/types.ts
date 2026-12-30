export type UserRole =
  | "admin"
  | "assistant"
  | "dispatching"
  | "radiology"
  | "laboratory";

/**
 * Étapes du parcours patient, dans l'ordre :
 * Enregistrement -> Radiologie -> Laboratoire -> Terminé.
 * Un ticket n'est actif que dans UNE étape à la fois (champ `stage`).
 */
export type ServiceStage = "registration" | "radiology" | "laboratory" | "done";

/** Étapes situées après l'enregistrement, gérées par un sous-état dédié. */
export type DownstreamStage = "radiology" | "laboratory";

/**
 * Statut d'un ticket dans une étape aval :
 * waiting (prêt / en attente) -> called (appelé, annoncé à l'écran)
 * -> in_progress (patient pris en charge) -> completed.
 */
export type StageStatus = "waiting" | "called" | "in_progress" | "completed";

/** Passage d'un ticket dans une étape aval (Radiologie ou Laboratoire). */
export interface StageProgress {
  status: StageStatus;
  /** Entrée dans la file de l'étape (ordre FIFO de l'étape). */
  queuedAt: Date;
  calledAt?: Date | null;
  startedAt?: Date | null;
  completedAt?: Date | null;
  operatorId?: string | null;
  operatorName?: string | null;
  /** Mise en priorité dans la file de l'étape. */
  priorityAt?: Date | null;
  serviceDurationSeconds?: number | null;
}

export interface User {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  color?: string;
  block?: string;
  startNumber?: number;
  isActive: boolean;
  createdAt: Date;
}

export interface QueueNumber {
  id: string;
  number: number;
  status: "waiting" | "current" | "completed";
  assistantId?: string | null;
  assistantName?: string | null;
  block?: string | null;
  createdAt: Date;
  calledAt?: Date | null;
  completedAt?: Date | null;
  serviceDurationSeconds?: number;
  /** Date de mise en priorité : un ticket "waiting" prioritaire passe devant la file FIFO. */
  priorityAt?: Date | null;
  /**
   * Étape active du parcours. Les champs `status`, `assistantId`, `calledAt`,
   * `completedAt`, `priorityAt` ci-dessus décrivent l'étape d'enregistrement.
   * Absent sur les anciens documents : voir getTicketStage() (lib/stages.ts).
   */
  stage?: ServiceStage;
  radiology?: StageProgress | null;
  laboratory?: StageProgress | null;
  /** Fin du parcours complet (sortie du laboratoire). */
  journeyCompletedAt?: Date | null;
}

export interface QueueState {
  id: string;
  currentNumber: number | null;
  nextNumber: number | null;
  currentAssistantId?: string | null;
  updatedAt: Date;
  currentNumberA?: number | null;
  nextNumberA?: number | null;
  currentAssistantIdA?: string | null;
  currentNumberB?: number | null;
  nextNumberB?: number | null;
  currentAssistantIdB?: string | null;
}
