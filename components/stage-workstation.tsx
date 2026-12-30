"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { motion, AnimatePresence } from "framer-motion";
import {
  Bell,
  CheckCircle2,
  Circle,
  Clock,
  History,
  Loader2,
  LogOut,
  Monitor,
  PhoneCall,
  Play,
  RotateCcw,
  UserX,
  Users,
  Zap,
} from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { signOut } from "@/lib/auth-service";
import { useQueueNumbers } from "@/lib/queue-hooks";
import { formatNumberToCode } from "@/lib/queue-service";
import {
  callStageTicket,
  completeStageTicket,
  recallStageTicket,
  requeueStageTicket,
  setStageTicketPriority,
  startStageTicket,
} from "@/lib/stage-service";
import {
  NEXT_STAGE,
  STAGE_LABELS,
  STAGE_STATUS_LABELS,
  getStageWaitingQueue,
  getTicketStage,
  isStageActiveStatus,
  ticketsInStage,
} from "@/lib/stages";
import type { DownstreamStage } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { useToast } from "@/hooks/use-toast";

/** Classes Tailwind complètes par étape (pas de classes construites dynamiquement). */
const THEMES: Record<
  DownstreamStage,
  {
    accent: string;
    soft: string;
    border: string;
    button: string;
    shadow: string;
    dot: string;
  }
> = {
  radiology: {
    accent: "text-orange-600",
    soft: "bg-orange-50/60",
    border: "border-orange-100",
    button: "bg-orange-600 hover:bg-orange-700",
    shadow: "shadow-orange-200",
    dot: "bg-orange-500",
  },
  laboratory: {
    accent: "text-emerald-600",
    soft: "bg-emerald-50/60",
    border: "border-emerald-100",
    button: "bg-emerald-600 hover:bg-emerald-700",
    shadow: "shadow-emerald-200",
    dot: "bg-emerald-500",
  },
};

const HISTORY_SIZE = 15;

function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const m = Math.floor(s / 60)
    .toString()
    .padStart(2, "0");
  return `${m}:${(s % 60).toString().padStart(2, "0")}`;
}

function minutesSince(date: Date | null | undefined, now: number): string {
  if (!date) return "—";
  const min = Math.max(0, Math.floor((now - date.getTime()) / 60000));
  return min < 1 ? "< 1 min" : `${min} min`;
}

function blockLabel(block?: string | null): string {
  return (block || "").toLowerCase() === "block b" ? "Bloc B" : "Bloc A";
}

/**
 * Poste de travail d'une étape aval (Radiologie ou Laboratoire) :
 * file des tickets prêts, appel / prise en charge / fin, priorités et
 * historique récent. Tout est temps réel (onSnapshot via useQueueNumbers).
 */
export function StageWorkstation({ stage }: { stage: DownstreamStage }) {
  const router = useRouter();
  const { toast } = useToast();
  const { user, loading: authLoading } = useAuth();
  const queueNumbers = useQueueNumbers();
  const theme = THEMES[stage];
  const label = STAGE_LABELS[stage];
  const nextStage = NEXT_STAGE[stage];
  const previousStageLabel =
    stage === "radiology"
      ? STAGE_LABELS.registration.fr
      : STAGE_LABELS.radiology.fr;

  // Verrou local : une seule action à la fois (évite les doubles clics)
  const actionInFlightRef = useRef(false);
  const [pending, setPending] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    if (!authLoading && (!user || (user.role !== stage && user.role !== "admin"))) {
      router.push("/login");
    }
  }, [user, authLoading, router, stage]);

  const stageTickets = ticketsInStage(queueNumbers, stage);
  const waiting = getStageWaitingQueue(queueNumbers, stage);
  const active = stageTickets.filter((t) =>
    isStageActiveStatus(t.progress.status),
  );
  const myTicket = user
    ? active.find((t) => t.progress.operatorId === user.id)
    : undefined;
  const othersActive = active.filter((t) => t.id !== myTicket?.id);

  // Historique : tickets passés par cette étape, quelle que soit leur étape actuelle
  const history = queueNumbers
    .map((t) => ({ ticket: t, progress: t[stage] }))
    .filter(
      (h) => h.progress?.status === "completed" && h.progress.completedAt,
    )
    .sort(
      (a, b) =>
        b.progress!.completedAt!.getTime() - a.progress!.completedAt!.getTime(),
    );
  const recentHistory = history.slice(0, HISTORY_SIZE);
  const myCompletedCount = user
    ? history.filter((h) => h.progress!.operatorId === user.id).length
    : 0;
  const durations = history
    .map((h) => h.progress!.serviceDurationSeconds)
    .filter((d): d is number => d != null);
  const avgDuration =
    durations.length > 0
      ? durations.reduce((sum, d) => sum + d, 0) / durations.length
      : null;

  // Tickets en cours à l'étape précédente : ils arriveront bientôt ici
  const upstreamCount = queueNumbers.filter((t) =>
    stage === "radiology"
      ? getTicketStage(t) === "registration" && t.status === "current"
      : getTicketStage(t) === "radiology",
  ).length;

  const serviceStart =
    myTicket?.progress.startedAt ?? myTicket?.progress.calledAt ?? null;
  const elapsed = serviceStart ? (now - serviceStart.getTime()) / 1000 : 0;

  async function run(
    key: string,
    action: () => Promise<unknown>,
    success?: { title: string; description?: string },
  ) {
    if (actionInFlightRef.current) return;
    actionInFlightRef.current = true;
    setPending(key);
    try {
      await action();
      if (success) toast(success);
    } catch (error: any) {
      toast({
        title: "Erreur",
        description: error?.message || "Action impossible.",
        variant: "destructive",
      });
    } finally {
      actionInFlightRef.current = false;
      setPending(null);
    }
  }

  function handleCall(ticketId?: string) {
    if (!user) return;
    return run(ticketId ? `call-${ticketId}` : "call-next", async () => {
      const called = await callStageTicket(
        stage,
        { id: user.id, name: user.name },
        ticketId,
      );
      const code = formatNumberToCode(called.number);
      toast(
        ticketId && called.id !== ticketId
          ? {
              title: "Ticket déjà appelé par un autre poste",
              description: `Le ticket suivant ${code} vous a été attribué.`,
            }
          : { title: "Ticket appelé", description: `Ticket ${code} annoncé.` },
      );
    });
  }

  function handleComplete() {
    if (!user || !myTicket) return;
    const code = formatNumberToCode(myTicket.number);
    return run(
      "complete",
      () => completeStageTicket(stage, myTicket.id, user.id),
      {
        title: "Passage terminé",
        description:
          nextStage === "done"
            ? `Le parcours du ticket ${code} est terminé.`
            : `Le ticket ${code} est transféré en ${STAGE_LABELS[nextStage].fr}.`,
      },
    );
  }

  function handleRequeue() {
    if (!user || !myTicket) return;
    const code = formatNumberToCode(myTicket.number);
    if (!confirm(`Patient absent : remettre le ticket ${code} en fin de file ?`))
      return;
    return run(
      "requeue",
      () => requeueStageTicket(stage, myTicket.id, user.id),
      {
        title: "Ticket remis en file",
        description: `Le ticket ${code} repart en fin de file.`,
      },
    );
  }

  async function handleLogout() {
    await signOut();
    router.push("/login");
  }

  if (authLoading || !user) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center">
        <div className="flex flex-col items-center gap-4">
          <Loader2 className="w-10 h-10 text-blue-500 animate-spin" />
          <p className="text-slate-400 font-medium">Authentification...</p>
        </div>
      </div>
    );
  }

  const busy = pending !== null;

  return (
    <div className="min-h-screen bg-[#f8fafc] p-4 lg:p-12">
      <div className="max-w-6xl mx-auto space-y-8">
        {/* Header */}
        <header className="flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="space-y-1">
            <h1 className="text-4xl font-black text-slate-900 tracking-tight">
              Poste {label.fr}
            </h1>
            <div className="flex items-center gap-2 px-3 py-1.5 bg-white border border-slate-200 rounded-full w-fit shadow-sm">
              <Circle
                className="w-3 h-3 animate-pulse"
                fill={user.color || "#64748b"}
                color={user.color || "#64748b"}
              />
              <p className="text-sm font-bold text-slate-700">{user.name}</p>
              <Badge className="text-[10px] uppercase tracking-wider bg-slate-900 border-none">
                {label.fr}
              </Badge>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <Button
              variant="outline"
              onClick={() => window.open("/display", "_blank")}
              className="bg-white hover:bg-slate-50 border-slate-200 shadow-sm gap-2"
            >
              <Monitor className="w-4 h-4" />
              Écran public
            </Button>
            <Button
              variant="ghost"
              onClick={handleLogout}
              className="text-slate-500 hover:text-red-600 hover:bg-red-50 gap-2"
            >
              <LogOut className="w-4 h-4" />
              Déconnexion
            </Button>
          </div>
        </header>

        {/* Indicateurs */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {[
            { label: "En attente", value: waiting.length },
            { label: `En cours (${previousStageLabel})`, value: upstreamCount },
            { label: "Terminés par moi", value: myCompletedCount },
            {
              label: "Durée moyenne",
              value: avgDuration != null ? formatDuration(avgDuration) : "—",
            },
          ].map((tile) => (
            <div
              key={tile.label}
              className="bg-white rounded-2xl border border-slate-100 shadow-sm p-4"
            >
              <p className="text-[11px] font-bold text-slate-400 uppercase tracking-widest">
                {tile.label}
              </p>
              <p className="text-3xl font-black text-slate-900 tabular-nums mt-1">
                {tile.value}
              </p>
            </div>
          ))}
        </div>

        <div className="grid lg:grid-cols-3 gap-8">
          <div className="lg:col-span-2 space-y-6">
            {/* Ticket du poste */}
            <Card className="border-none shadow-xl shadow-slate-900/5 bg-white overflow-hidden">
              <CardHeader className="border-b border-slate-50 pb-6">
                <div className="flex items-center justify-between">
                  <div>
                    <CardTitle className="text-xl">Mon poste</CardTitle>
                    <CardDescription>
                      Appeler, prendre en charge puis terminer le passage en{" "}
                      {label.fr.toLowerCase()}.
                    </CardDescription>
                  </div>
                  <Badge variant="outline" className="px-3 py-1">
                    {waiting.length} en attente
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="p-8">
                {myTicket ? (
                  <div className="space-y-8">
                    <div
                      className={`p-6 rounded-3xl border ${theme.soft} ${theme.border} flex flex-wrap items-center justify-between gap-6`}
                    >
                      <div>
                        <p
                          className={`text-xs font-bold uppercase tracking-widest mb-3 ${theme.accent}`}
                        >
                          {myTicket.progress.status === "called"
                            ? "Appelé — en attente du patient"
                            : "Patient en cours de prise en charge"}
                        </p>
                        <p className="text-7xl font-black text-slate-900 tracking-tighter">
                          {formatNumberToCode(myTicket.number)}
                        </p>
                        <div className="mt-3 flex flex-wrap items-center gap-2">
                          <Badge className="bg-slate-900 border-none text-[10px] uppercase">
                            {blockLabel(myTicket.block)}
                          </Badge>
                          {myTicket.progress.priorityAt && (
                            <Badge className="bg-red-600 border-none text-[10px] uppercase">
                              Prioritaire
                            </Badge>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 bg-white rounded-full px-4 py-2 shadow-sm">
                        <Clock className={`w-4 h-4 ${theme.accent}`} />
                        <span className="text-lg font-bold text-slate-700 tabular-nums">
                          {formatDuration(elapsed)}
                        </span>
                      </div>
                    </div>

                    <div className="grid sm:grid-cols-2 gap-3">
                      {myTicket.progress.status === "called" ? (
                        <Button
                          onClick={() =>
                            run(
                              "start",
                              () =>
                                startStageTicket(stage, myTicket.id, user.id),
                            )
                          }
                          disabled={busy}
                          className={`h-16 text-lg font-bold rounded-2xl text-white ${theme.button}`}
                        >
                          {pending === "start" ? (
                            <Loader2 className="w-5 h-5 animate-spin mr-2" />
                          ) : (
                            <Play className="w-5 h-5 mr-2" />
                          )}
                          Patient présent — démarrer
                        </Button>
                      ) : (
                        <Button
                          onClick={handleComplete}
                          disabled={busy}
                          className={`h-16 text-lg font-bold rounded-2xl text-white ${theme.button}`}
                        >
                          {pending === "complete" ? (
                            <Loader2 className="w-5 h-5 animate-spin mr-2" />
                          ) : (
                            <CheckCircle2 className="w-5 h-5 mr-2" />
                          )}
                          {nextStage === "done"
                            ? "Terminer le parcours"
                            : `Terminer → ${STAGE_LABELS[nextStage].fr}`}
                        </Button>
                      )}
                      {myTicket.progress.status === "called" && (
                        <Button
                          onClick={handleComplete}
                          disabled={busy}
                          variant="outline"
                          className="h-16 text-base font-bold rounded-2xl"
                        >
                          {pending === "complete" ? (
                            <Loader2 className="w-5 h-5 animate-spin mr-2" />
                          ) : (
                            <CheckCircle2 className="w-5 h-5 mr-2" />
                          )}
                          {nextStage === "done"
                            ? "Terminer le parcours"
                            : `Terminer → ${STAGE_LABELS[nextStage].fr}`}
                        </Button>
                      )}
                      <Button
                        onClick={() =>
                          run(
                            "recall",
                            () => recallStageTicket(stage, myTicket.id, user.id),
                            {
                              title: "Rappel envoyé",
                              description: `Ticket ${formatNumberToCode(myTicket.number)} annoncé à nouveau.`,
                            },
                          )
                        }
                        disabled={busy}
                        variant="outline"
                        className="h-14 rounded-2xl font-semibold"
                      >
                        {pending === "recall" ? (
                          <Loader2 className="w-4 h-4 animate-spin mr-2" />
                        ) : (
                          <RotateCcw className="w-4 h-4 mr-2" />
                        )}
                        Rappeler
                      </Button>
                      <Button
                        onClick={handleRequeue}
                        disabled={busy}
                        variant="outline"
                        className="h-14 rounded-2xl font-semibold text-slate-600 hover:text-red-600 hover:bg-red-50"
                      >
                        {pending === "requeue" ? (
                          <Loader2 className="w-4 h-4 animate-spin mr-2" />
                        ) : (
                          <UserX className="w-4 h-4 mr-2" />
                        )}
                        Absent — remettre en file
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-8">
                    <div className="grid grid-cols-2 gap-8">
                      <div
                        className={`p-6 rounded-3xl border ${theme.soft} ${theme.border}`}
                      >
                        <p
                          className={`text-xs font-bold uppercase tracking-widest mb-4 ${theme.accent}`}
                        >
                          Ticket actuel
                        </p>
                        <p className="text-7xl font-black text-slate-300 tracking-tighter">
                          --
                        </p>
                      </div>
                      <div className="p-6 bg-slate-50 rounded-3xl border border-slate-100">
                        <p className="text-xs font-bold text-slate-400 uppercase tracking-widest mb-4">
                          Suivant
                        </p>
                        <p className="text-7xl font-black text-slate-300 tracking-tighter">
                          {waiting[0]
                            ? formatNumberToCode(waiting[0].number)
                            : "--"}
                        </p>
                        {waiting[0]?.progress.priorityAt && (
                          <Badge className="mt-3 bg-red-600 border-none text-[10px] uppercase">
                            Prioritaire
                          </Badge>
                        )}
                      </div>
                    </div>
                    <Button
                      onClick={() => handleCall()}
                      disabled={busy || waiting.length === 0}
                      className={`w-full h-20 text-xl font-bold rounded-2xl text-white shadow-lg ${theme.button} ${theme.shadow} disabled:bg-slate-200 disabled:text-slate-400 disabled:shadow-none`}
                    >
                      {pending === "call-next" ? (
                        <Loader2 className="w-6 h-6 animate-spin mr-3" />
                      ) : (
                        <Bell className="w-6 h-6 mr-3" />
                      )}
                      {waiting.length === 0
                        ? "Aucun ticket en attente"
                        : "Appeler le patient suivant"}
                    </Button>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Autres postes de l'étape */}
            {othersActive.length > 0 && (
              <Card className="border-none shadow-xl shadow-slate-900/5 bg-white">
                <CardHeader className="border-b border-slate-50 pb-4">
                  <CardTitle className="text-base">Autres postes</CardTitle>
                </CardHeader>
                <CardContent className="p-4 flex flex-wrap gap-3">
                  {othersActive.map((t) => (
                    <div
                      key={t.id}
                      className="flex items-center gap-3 px-4 py-2 rounded-2xl bg-slate-50 border border-slate-100"
                    >
                      <span className="text-xl font-black text-slate-900">
                        {formatNumberToCode(t.number)}
                      </span>
                      <span className="text-sm text-slate-500">
                        {t.progress.operatorName || "Poste"}
                      </span>
                      <Badge variant="outline" className="text-[10px] uppercase">
                        {STAGE_STATUS_LABELS[t.progress.status]}
                      </Badge>
                    </div>
                  ))}
                </CardContent>
              </Card>
            )}

            {/* Historique récent */}
            <Card className="border-none shadow-xl shadow-slate-900/5 bg-white">
              <CardHeader className="border-b border-slate-50 pb-4">
                <div className="flex items-center gap-2">
                  <History className={`w-5 h-5 ${theme.accent}`} />
                  <CardTitle className="text-lg">Historique récent</CardTitle>
                </div>
              </CardHeader>
              <CardContent className="p-0">
                {recentHistory.length === 0 ? (
                  <p className="text-sm text-slate-400 p-6">
                    Aucun passage terminé pour le moment.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-50">
                    {recentHistory.map(({ ticket, progress }) => {
                      const current = getTicketStage(ticket);
                      return (
                        <div
                          key={ticket.id}
                          className="px-6 py-3 flex items-center justify-between gap-4"
                        >
                          <div className="flex items-center gap-4 min-w-0">
                            <span className="text-lg font-black text-slate-900 w-14">
                              {formatNumberToCode(ticket.number)}
                            </span>
                            <span className="text-sm text-slate-500 truncate">
                              {progress!.operatorName || "Poste"}
                            </span>
                          </div>
                          <div className="flex items-center gap-3 shrink-0">
                            {progress!.serviceDurationSeconds != null && (
                              <span className="text-[11px] text-slate-400 tabular-nums bg-slate-50 px-2 py-0.5 rounded-full">
                                {formatDuration(progress!.serviceDurationSeconds)}
                              </span>
                            )}
                            <span className="text-[11px] text-slate-400 tabular-nums">
                              {progress!.completedAt!.toLocaleTimeString([], {
                                hour: "2-digit",
                                minute: "2-digit",
                              })}
                            </span>
                            <Badge
                              variant="outline"
                              className="text-[10px] uppercase"
                            >
                              {current === "done"
                                ? "Parcours terminé"
                                : `→ ${STAGE_LABELS[current].fr}`}
                            </Badge>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </CardContent>
            </Card>
          </div>

          {/* File d'attente de l'étape */}
          <div className="lg:col-span-1">
            <Card className="h-full border-none shadow-xl shadow-slate-900/5 bg-white">
              <CardHeader className="border-b border-slate-50">
                <div className="flex items-center gap-2">
                  <Users className={`w-5 h-5 ${theme.accent}`} />
                  <CardTitle className="text-lg">File {label.fr}</CardTitle>
                </div>
                <CardDescription>
                  Tickets terminés en {previousStageLabel.toLowerCase()}, prêts
                  pour la {label.fr.toLowerCase()}.
                </CardDescription>
              </CardHeader>
              <CardContent className="p-0">
                <div className="max-h-[640px] overflow-y-auto divide-y divide-slate-50">
                  {waiting.length === 0 ? (
                    <div className="flex flex-col items-center justify-center py-20 px-6 text-center">
                      <div className="w-12 h-12 bg-slate-50 rounded-full flex items-center justify-center mb-4">
                        <Users className="w-6 h-6 text-slate-300" />
                      </div>
                      <p className="text-sm font-medium text-slate-400">
                        File vide
                      </p>
                    </div>
                  ) : (
                    <AnimatePresence initial={false}>
                      {waiting.map((t, index) => {
                        const isPriority = !!t.progress.priorityAt;
                        return (
                          <motion.div
                            key={t.id}
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            className={`p-4 flex items-center justify-between ${
                              index === 0 ? theme.soft : ""
                            }`}
                          >
                            <div className="flex items-center gap-3">
                              <span className="text-xl font-black text-slate-900 w-12">
                                {formatNumberToCode(t.number)}
                              </span>
                              <div className="flex flex-col gap-1">
                                <div className="flex gap-1">
                                  <Badge className="text-[10px] w-fit uppercase px-1.5 py-0 border-none bg-slate-400">
                                    {blockLabel(t.block)}
                                  </Badge>
                                  {isPriority && (
                                    <Badge className="text-[10px] w-fit uppercase px-1.5 py-0 border-none bg-red-600">
                                      Prioritaire
                                    </Badge>
                                  )}
                                </div>
                                <span className="text-[11px] text-slate-400 tabular-nums">
                                  Attente : {minutesSince(t.progress.queuedAt, now)}
                                </span>
                              </div>
                            </div>
                            <div className="flex items-center gap-1">
                              <Button
                                size="icon"
                                variant="ghost"
                                disabled={busy}
                                onClick={() =>
                                  run(
                                    `prio-${t.id}`,
                                    () =>
                                      setStageTicketPriority(
                                        stage,
                                        t.id,
                                        !isPriority,
                                      ),
                                    {
                                      title: isPriority
                                        ? "Priorité retirée"
                                        : "Priorité enregistrée",
                                      description: `Ticket ${formatNumberToCode(t.number)}.`,
                                    },
                                  )
                                }
                                className={`h-8 w-8 ${
                                  isPriority
                                    ? "text-red-600 hover:bg-red-50"
                                    : "text-slate-300 hover:text-red-600 hover:bg-red-50"
                                }`}
                                title={
                                  isPriority
                                    ? "Retirer la priorité"
                                    : "Mettre en priorité"
                                }
                              >
                                {pending === `prio-${t.id}` ? (
                                  <Loader2 className="w-4 h-4 animate-spin" />
                                ) : (
                                  <Zap
                                    className="w-4 h-4"
                                    fill={isPriority ? "currentColor" : "none"}
                                  />
                                )}
                              </Button>
                              <Button
                                size="icon"
                                variant="ghost"
                                disabled={busy || !!myTicket}
                                onClick={() => handleCall(t.id)}
                                className={`h-8 w-8 ${theme.accent} hover:bg-slate-50`}
                                title={
                                  myTicket
                                    ? "Terminez d'abord votre ticket en cours"
                                    : "Appeler ce ticket"
                                }
                              >
                                {pending === `call-${t.id}` ? (
                                  <Loader2 className="w-4 h-4 animate-spin" />
                                ) : (
                                  <PhoneCall className="w-4 h-4" />
                                )}
                              </Button>
                            </div>
                          </motion.div>
                        );
                      })}
                    </AnimatePresence>
                  )}
                </div>
              </CardContent>
            </Card>
          </div>
        </div>
      </div>
      <p className="text-center mt-10 text-gray-900 text-xs">
        &copy; {new Date().getFullYear()} - International Organization for
        Migration
      </p>
    </div>
  );
}
