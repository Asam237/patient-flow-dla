import { Timestamp } from "firebase/firestore";
import type {
  DownstreamStage,
  QueueNumber,
  ServiceStage,
  StageProgress,
  StageStatus,
} from "./types";

/**
 * Parcours patient séquentiel (helpers purs, sans accès Firestore).
 *
 * Modèle : un seul document `queue_numbers` par ticket, qui traverse les
 * étapes dans l'ordre. Le champ `stage` désigne l'unique étape où le ticket
 * est actif : un ticket ne peut donc pas être dans deux files à la fois.
 * - registration : champs historiques du ticket (status, assistantId, ...) ;
 * - radiology / laboratory : sous-objet `radiology` / `laboratory` ;
 * - done : parcours terminé (`journeyCompletedAt`).
 */

export const DOWNSTREAM_STAGES: DownstreamStage[] = ["radiology", "laboratory"];

export const STAGE_LABELS: Record<ServiceStage, { fr: string; en: string }> = {
  registration: { fr: "Enregistrement", en: "Registration" },
  radiology: { fr: "Radiologie", en: "Radiology" },
  laboratory: { fr: "Laboratoire", en: "Laboratory" },
  done: { fr: "Parcours terminé", en: "Completed" },
};

/** Étape suivante une fois l'étape courante terminée (aucun saut possible). */
export const NEXT_STAGE: Record<Exclude<ServiceStage, "done">, ServiceStage> = {
  registration: "radiology",
  radiology: "laboratory",
  laboratory: "done",
};

export const STAGE_STATUS_LABELS: Record<StageStatus, string> = {
  waiting: "En attente",
  called: "Appelé",
  in_progress: "En cours",
  completed: "Terminé",
};

/** Statuts "occupant un poste" dans une étape aval. */
export function isStageActiveStatus(status?: StageStatus | null): boolean {
  return status === "called" || status === "in_progress";
}

/**
 * Étape active d'un ticket. Les documents créés avant l'introduction du
 * parcours n'ont pas de `stage` : un ticket déjà terminé à l'enregistrement
 * est alors considéré comme sorti du circuit (il n'inonde pas la Radiologie).
 */
export function getTicketStage(
  ticket: Pick<QueueNumber, "stage" | "status">,
): ServiceStage {
  if (ticket.stage) return ticket.stage;
  return ticket.status === "completed" ? "done" : "registration";
}

/** Vrai tant que le ticket n'a pas terminé tout le parcours. */
export function isTicketInCircuit(
  ticket: Pick<QueueNumber, "stage" | "status">,
): boolean {
  return getTicketStage(ticket) !== "done";
}

export function getStageProgress(
  ticket: QueueNumber,
  stage: DownstreamStage,
): StageProgress | null {
  return ticket[stage] ?? null;
}

/** Tickets actuellement actifs dans une étape aval (avec leur sous-état). */
export function ticketsInStage(
  tickets: QueueNumber[],
  stage: DownstreamStage,
): Array<QueueNumber & { progress: StageProgress }> {
  return tickets
    .filter((t) => getTicketStage(t) === stage && t[stage])
    .map((t) => ({ ...t, progress: t[stage]! }));
}

/**
 * Ordre d'appel dans une étape aval :
 * 1. prioritaires d'abord (le premier mis en priorité passe en premier) ;
 * 2. puis FIFO par ordre d'arrivée dans l'étape (et non par numéro : un B05
 *    sorti de l'enregistrement avant un A40 passe avant lui).
 */
export function compareStageWaitingOrder(
  a: { number: number; progress: Pick<StageProgress, "priorityAt" | "queuedAt"> },
  b: { number: number; progress: Pick<StageProgress, "priorityAt" | "queuedAt"> },
): number {
  const pa = a.progress.priorityAt?.getTime() ?? null;
  const pb = b.progress.priorityAt?.getTime() ?? null;
  if (pa != null && pb != null) return pa - pb || a.number - b.number;
  if (pa != null) return -1;
  if (pb != null) return 1;
  return (
    a.progress.queuedAt.getTime() - b.progress.queuedAt.getTime() ||
    a.number - b.number
  );
}

/** File d'attente triée d'une étape aval. */
export function getStageWaitingQueue(
  tickets: QueueNumber[],
  stage: DownstreamStage,
) {
  return ticketsInStage(tickets, stage)
    .filter((t) => t.progress.status === "waiting")
    .sort(compareStageWaitingOrder);
}

/**
 * Champs Firestore à écrire pour faire entrer un ticket dans une étape :
 * le ticket quitte l'étape précédente et devient "prêt" dans la suivante.
 */
export function stageEntryPayload(
  stage: ServiceStage,
  now: Timestamp,
): Record<string, any> {
  if (stage === "registration") return { stage };
  if (stage === "done") return { stage, journeyCompletedAt: now };
  return {
    stage,
    [stage]: {
      status: "waiting",
      queuedAt: now,
      calledAt: null,
      startedAt: null,
      completedAt: null,
      operatorId: null,
      operatorName: null,
      priorityAt: null,
      serviceDurationSeconds: null,
    },
  };
}

function toDate(value: any): Date | null {
  if (!value) return null;
  if (typeof value.toDate === "function") return value.toDate();
  const d = new Date(value);
  return isNaN(d.getTime()) ? null : d;
}

/** Mapper Firestore -> StageProgress (sous-objet radiology / laboratory). */
export function mapStageProgress(data: any): StageProgress | null {
  if (!data || typeof data !== "object" || !data.status) return null;
  return {
    status: data.status,
    queuedAt: toDate(data.queuedAt) ?? new Date(0),
    calledAt: toDate(data.calledAt),
    startedAt: toDate(data.startedAt),
    completedAt: toDate(data.completedAt),
    operatorId: data.operatorId || null,
    operatorName: data.operatorName || null,
    priorityAt: toDate(data.priorityAt),
    serviceDurationSeconds: data.serviceDurationSeconds ?? null,
  };
}
