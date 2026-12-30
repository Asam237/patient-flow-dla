import { useEffect, useState } from "react";
import { collection, doc, onSnapshot } from "firebase/firestore";
import { db } from "./firebase";
import type { QueueNumber, QueueState, User } from "./types";
import { getTicketStage, mapStageProgress } from "./stages";

/** Mapper Firestore -> QueueNumber, partagé par les hooks et l'écran public. */
export function mapQueueNumber(id: string, data: any): QueueNumber {
  return {
    id,
    number: data.number,
    block: (data.block as string) || "block a",
    status: data.status,
    assistantId: data.assistantId || null,
    assistantName: data.assistantName || null,
    createdAt: data.createdAt?.toDate() || new Date(),
    calledAt: data.calledAt?.toDate() || null,
    completedAt: data.completedAt?.toDate() || null,
    serviceDurationSeconds: data.serviceDurationSeconds || null,
    priorityAt: data.priorityAt?.toDate?.() || null,
    // Anciens documents sans `stage` : voir getTicketStage()
    stage: getTicketStage({ stage: data.stage, status: data.status }),
    radiology: mapStageProgress(data.radiology),
    laboratory: mapStageProgress(data.laboratory),
    journeyCompletedAt: data.journeyCompletedAt?.toDate?.() || null,
  };
}

function mapQueueState(id: string, data: any): QueueState {
  return {
    id,
    currentNumber: data.currentNumber ?? null,
    nextNumber: data.nextNumber ?? null,
    currentAssistantId: data.currentAssistantId || null,
    currentNumberA: data.currentNumberA ?? null,
    nextNumberA: data.nextNumberA ?? null,
    currentAssistantIdA: data.currentAssistantIdA || null,
    currentNumberB: data.currentNumberB ?? null,
    nextNumberB: data.nextNumberB ?? null,
    currentAssistantIdB: data.currentAssistantIdB || null,
    updatedAt: data.updatedAt?.toDate() || new Date(),
  };
}

function mapUser(id: string, data: any): User {
  return {
    id,
    email: data.email,
    name: data.name,
    role: data.role,
    block: data.block || (data.startNumber >= 100 ? "block b" : "block a"),
    startNumber: data.startNumber ?? 0,
    color: data.color,
    isActive: data.isActive,
    createdAt: data.createdAt?.toDate() || new Date(),
  };
}

/** Liste temps réel des numéros de la file, triée par numéro. */
export function useQueueNumbers() {
  const [queueNumbers, setQueueNumbers] = useState<QueueNumber[]>([]);

  useEffect(() => {
    return onSnapshot(
      collection(db, "queue_numbers"),
      (snapshot) => {
        const numbers = snapshot.docs
          .map((docSnap) => mapQueueNumber(docSnap.id, docSnap.data()))
          .sort((a, b) => a.number - b.number);
        setQueueNumbers(numbers);
      },
      (error) => {
        console.error("[useQueueNumbers] Firestore listen error:", error);
      },
    );
  }, []);

  return queueNumbers;
}

/**
 * Historique temps réel des tickets archivés lors des resets (`queue_history`).
 * Sert uniquement aux statistiques : à combiner avec useQueueNumbers().
 *
 * Cette collection grossit sans limite et chaque abonnement la relit en entier
 * (quota Firestore) : ne passer `enabled` à true que lorsque les statistiques
 * sont affichées. Une fois ouvert, l'abonnement est conservé jusqu'au
 * démontage de la page, pour ne pas tout relire à chaque changement d'onglet.
 */
export function useQueueHistory(enabled: boolean) {
  const [history, setHistory] = useState<QueueNumber[]>([]);
  const [activated, setActivated] = useState(enabled);

  useEffect(() => {
    if (enabled) setActivated(true);
  }, [enabled]);

  useEffect(() => {
    if (!activated) return;
    return onSnapshot(
      collection(db, "queue_history"),
      (snapshot) => {
        setHistory(
          snapshot.docs.map((docSnap) =>
            mapQueueNumber(docSnap.id, docSnap.data()),
          ),
        );
      },
      (error) => {
        console.error("[useQueueHistory] Firestore listen error:", error);
      },
    );
  }, [activated]);

  return history;
}

/** État courant de la file (numéro en cours / suivant, par bloc) en temps réel. */
export function useQueueState() {
  const [queueState, setQueueState] = useState<QueueState | null>(null);

  useEffect(() => {
    return onSnapshot(
      doc(db, "queue_state", "current"),
      (docSnap) => {
        if (!docSnap.exists()) return;
        setQueueState(mapQueueState(docSnap.id, docSnap.data()));
      },
      (error) => {
        console.error("[useQueueState] Firestore listen error:", error);
      },
    );
  }, []);

  return queueState;
}

/** Liste temps réel de tous les utilisateurs (non filtrée par rôle). */
export function useUsers() {
  const [users, setUsers] = useState<User[]>([]);

  useEffect(() => {
    return onSnapshot(
      collection(db, "users"),
      (snapshot) => {
        setUsers(snapshot.docs.map((docSnap) => mapUser(docSnap.id, docSnap.data())));
      },
      (error) => {
        console.error(
          "[useUsers] Firestore listen error (souvent un problème de règles Firestore : la lecture de 'users' nécessite request.auth != null, or /display n'est pas authentifié) :",
          error,
        );
      },
    );
  }, []);

  return users;
}
