import {
  collection,
  doc,
  getDocs,
  query,
  runTransaction,
  Timestamp,
  where,
  type DocumentData,
  type Transaction,
} from "firebase/firestore";
import { db } from "./firebase";
import { formatNumberToCode } from "./queue-service";
import {
  NEXT_STAGE,
  STAGE_LABELS,
  STAGE_STATUS_LABELS,
  compareStageWaitingOrder,
  isStageActiveStatus,
  mapStageProgress,
  stageEntryPayload,
} from "./stages";
import type { DownstreamStage, StageProgress } from "./types";

/**
 * Opérations des postes Radiologie / Laboratoire.
 *
 * Chaque mutation passe par une transaction Firestore qui relit le ticket et
 * vérifie qu'il est toujours dans l'étape et le statut attendus avant
 * d'écrire : deux postes ne peuvent pas prendre le même ticket, et un ticket
 * ne peut ni sauter une étape ni se retrouver actif dans deux files.
 * Comme pour l'enregistrement, aucune requête composite : la file est
 * filtrée/triée côté client.
 */

const QUEUE_NUMBERS_COLLECTION = "queue_numbers";

export interface StageOperator {
  id: string;
  name?: string | null;
}

/** Levée quand le ticket visé a été pris par un autre poste entre-temps. */
class TicketAlreadyTakenError extends Error {}

const ticketRef = (id: string) => doc(db, QUEUE_NUMBERS_COLLECTION, id);

function readProgress(
  data: DocumentData | undefined,
  stage: DownstreamStage,
): StageProgress | null {
  if (!data || data.stage !== stage) return null;
  return mapStageProgress(data[stage]);
}

/**
 * Relit un ticket dans la transaction et vérifie qu'il est dans l'étape,
 * dans un des statuts autorisés et (si demandé) tenu par cet opérateur.
 */
async function getCheckedTicket(
  tx: Transaction,
  stage: DownstreamStage,
  ticketId: string,
  allowed: StageProgress["status"][],
  operatorId?: string,
) {
  const snap = await tx.get(ticketRef(ticketId));
  const data = snap.exists() ? snap.data() : undefined;
  const progress = readProgress(data, stage);
  const code = data ? formatNumberToCode(Number(data.number)) : "?";
  if (!data || !progress) {
    throw new Error(
      `Le ticket ${code} n'est plus dans la file ${STAGE_LABELS[stage].fr}.`,
    );
  }
  if (!allowed.includes(progress.status)) {
    throw new Error(
      `Action impossible : le ticket ${code} est « ${STAGE_STATUS_LABELS[progress.status]} ».`,
    );
  }
  if (operatorId && progress.operatorId && progress.operatorId !== operatorId) {
    throw new Error(
      `Le ticket ${code} est pris en charge par ${progress.operatorName || "un autre poste"}.`,
    );
  }
  return { snap, data, progress, code };
}

/** Photo des tickets de l'étape (les transactions client ne font pas de requêtes). */
async function loadStageTickets(stage: DownstreamStage) {
  const snapshot = await getDocs(
    query(
      collection(db, QUEUE_NUMBERS_COLLECTION),
      where("stage", "==", stage),
    ),
  );
  return snapshot.docs
    .map((d) => ({
      id: d.id,
      number: Number(d.data().number),
      progress: readProgress(d.data(), stage),
    }))
    .filter(
      (t): t is { id: string; number: number; progress: StageProgress } =>
        t.progress != null,
    );
}

/**
 * Appelle le prochain ticket de l'étape (prioritaires puis FIFO d'arrivée),
 * ou un ticket précis si ticketId est fourni. Si ce ticket vient d'être pris
 * par un autre poste, on bascule sur le suivant : l'appelant le détecte en
 * comparant l'id retourné à ticketId.
 * Un poste ne tient qu'un ticket à la fois : il doit terminer (ou déclarer
 * absent) son ticket en cours avant d'en appeler un autre.
 */
export async function callStageTicket(
  stage: DownstreamStage,
  operator: StageOperator,
  ticketId?: string,
): Promise<{ id: string; number: number }> {
  const tickets = await loadStageTickets(stage);

  const mine = tickets.find(
    (t) =>
      isStageActiveStatus(t.progress.status) &&
      t.progress.operatorId === operator.id,
  );
  if (mine) {
    throw new Error(
      `Terminez d'abord le ticket ${formatNumberToCode(mine.number)} en cours à votre poste.`,
    );
  }

  const fifo = tickets
    .filter((t) => t.progress.status === "waiting")
    .sort(compareStageWaitingOrder)
    .map((t) => t.id);
  const candidates = ticketId
    ? [ticketId, ...fifo.filter((id) => id !== ticketId)]
    : fifo;

  if (candidates.length === 0) {
    throw new Error(
      `Aucun ticket en attente en ${STAGE_LABELS[stage].fr}.`,
    );
  }

  for (const candidateId of candidates) {
    try {
      return await runTransaction(
        db,
        async (tx) => {
          const snap = await tx.get(ticketRef(candidateId));
          const progress = readProgress(snap.data(), stage);
          if (!progress || progress.status !== "waiting") {
            throw new TicketAlreadyTakenError();
          }
          const now = Timestamp.now();
          tx.update(snap.ref, {
            [`${stage}.status`]: "called",
            [`${stage}.calledAt`]: now,
            [`${stage}.startedAt`]: null,
            [`${stage}.operatorId`]: operator.id,
            [`${stage}.operatorName`]: operator.name || null,
          });
          return { id: candidateId, number: Number(snap.data()!.number) };
        },
        { maxAttempts: 10 },
      );
    } catch (error) {
      if (error instanceof TicketAlreadyTakenError) continue;
      throw error;
    }
  }

  throw new Error(`Aucun ticket en attente en ${STAGE_LABELS[stage].fr}.`);
}

/** Rappelle le ticket (nouvelle annonce sur l'écran public). */
export async function recallStageTicket(
  stage: DownstreamStage,
  ticketId: string,
  operatorId: string,
): Promise<void> {
  await runTransaction(db, async (tx) => {
    const { snap } = await getCheckedTicket(
      tx,
      stage,
      ticketId,
      ["called", "in_progress"],
      operatorId,
    );
    tx.update(snap.ref, { [`${stage}.calledAt`]: Timestamp.now() });
  });
}

/** Le patient s'est présenté : le ticket passe "en cours". */
export async function startStageTicket(
  stage: DownstreamStage,
  ticketId: string,
  operatorId: string,
): Promise<void> {
  await runTransaction(db, async (tx) => {
    const { snap } = await getCheckedTicket(
      tx,
      stage,
      ticketId,
      ["called"],
      operatorId,
    );
    tx.update(snap.ref, {
      [`${stage}.status`]: "in_progress",
      [`${stage}.startedAt`]: Timestamp.now(),
    });
  });
}

/**
 * Termine le passage dans l'étape et transfère le ticket à l'étape suivante
 * dans la même écriture atomique :
 * Radiologie -> file Laboratoire ; Laboratoire -> parcours terminé.
 * Retourne l'étape où se trouve désormais le ticket.
 */
export async function completeStageTicket(
  stage: DownstreamStage,
  ticketId: string,
  operatorId: string,
) {
  return runTransaction(db, async (tx) => {
    const { snap, progress } = await getCheckedTicket(
      tx,
      stage,
      ticketId,
      ["called", "in_progress"],
      operatorId,
    );
    const now = Timestamp.now();
    const serviceStart = progress.startedAt ?? progress.calledAt;
    const nextStage = NEXT_STAGE[stage];
    tx.update(snap.ref, {
      [`${stage}.status`]: "completed",
      [`${stage}.completedAt`]: now,
      [`${stage}.serviceDurationSeconds`]: serviceStart
        ? Math.max(
            0,
            Math.floor((now.toMillis() - serviceStart.getTime()) / 1000),
          )
        : null,
      ...stageEntryPayload(nextStage, now),
    });
    return nextStage;
  });
}

/**
 * Patient absent : le ticket libère le poste et repart en fin de file de
 * l'étape (sa priorité éventuelle est conservée).
 */
export async function requeueStageTicket(
  stage: DownstreamStage,
  ticketId: string,
  operatorId: string,
): Promise<void> {
  await runTransaction(db, async (tx) => {
    const { snap } = await getCheckedTicket(
      tx,
      stage,
      ticketId,
      ["called", "in_progress"],
      operatorId,
    );
    tx.update(snap.ref, {
      [`${stage}.status`]: "waiting",
      [`${stage}.queuedAt`]: Timestamp.now(),
      [`${stage}.calledAt`]: null,
      [`${stage}.startedAt`]: null,
      [`${stage}.operatorId`]: null,
      [`${stage}.operatorName`]: null,
    });
  });
}

/** Met (ou retire) un ticket en attente en priorité dans la file de l'étape. */
export async function setStageTicketPriority(
  stage: DownstreamStage,
  ticketId: string,
  priority: boolean,
): Promise<void> {
  await runTransaction(db, async (tx) => {
    const { snap } = await getCheckedTicket(tx, stage, ticketId, ["waiting"]);
    tx.update(snap.ref, {
      [`${stage}.priorityAt`]: priority ? Timestamp.now() : null,
    });
  });
}
