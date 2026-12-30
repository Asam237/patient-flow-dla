"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import {
  addNumberToQueue,
  deleteQueueNumber,
  resetQueue,
  formatNumberToCode,
  compareWaitingOrder,
  parseTicketCode,
  setTicketPriority,
  removeTicketPriority,
} from "@/lib/queue-service";
import {
  useQueueHistory,
  useQueueNumbers,
  useQueueState,
  useUsers,
} from "@/lib/queue-hooks";
import {
  createAssistantAccount,
  deleteAssistant,
  updateUserAccount,
  signOut,
  type StaffRole,
} from "@/lib/auth-service";
import {
  DOWNSTREAM_STAGES,
  STAGE_LABELS,
  getStageWaitingQueue,
  getTicketStage,
  isStageActiveStatus,
  isTicketInCircuit,
  ticketsInStage,
} from "@/lib/stages";
import { useAuth } from "@/lib/auth-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Plus,
  Trash2,
  RotateCcw,
  UserPlus,
  Circle,
  LogOut,
  Loader2,
  Monitor,
  LayoutDashboard,
  Hash,
  BarChart3,
  AlertTriangle,
  Pencil,
  Zap,
  X,
} from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import type { QueueNumber, User } from "@/lib/types";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { AnalyticsPanel } from "@/components/analytics-panel";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";

type Block = "block a" | "block b";

const STAFF_ROLES: StaffRole[] = [
  "assistant",
  "dispatching",
  "radiology",
  "laboratory",
];
const ROLE_LABELS: Record<StaffRole, string> = {
  assistant: "Box",
  dispatching: "Dispatching",
  radiology: "Radiologie",
  laboratory: "Laboratoire",
};

/**
 * Vue d'ensemble temps réel des étapes Radiologie / Laboratoire :
 * tickets en cours par poste, prochain ticket et nombre en attente.
 */
function StageOverview({ queueNumbers }: { queueNumbers: QueueNumber[] }) {
  const doneCount = queueNumbers.filter(
    (n) => getTicketStage(n) === "done",
  ).length;
  return (
    <Card className="border-none shadow-xl shadow-indigo-900/5 bg-white overflow-hidden rounded-3xl">
      <CardHeader className="bg-slate-50/50 border-b border-slate-100">
        <CardTitle className="text-slate-800 text-lg flex items-center gap-2">
          <Circle className="w-2 h-2 fill-green-500 text-green-500" />
          Parcours patient — Radiologie &amp; Laboratoire
        </CardTitle>
        <CardDescription>
          Enregistrement → Radiologie → Laboratoire. {doneCount} parcours
          terminé{doneCount > 1 ? "s" : ""}.
        </CardDescription>
      </CardHeader>
      <CardContent className="pt-6 grid md:grid-cols-2 gap-6">
        {DOWNSTREAM_STAGES.map((stage) => {
          const waiting = getStageWaitingQueue(queueNumbers, stage);
          const active = ticketsInStage(queueNumbers, stage).filter((t) =>
            isStageActiveStatus(t.progress.status),
          );
          const isRadio = stage === "radiology";
          return (
            <div
              key={stage}
              className={`p-6 rounded-[2rem] border ${
                isRadio
                  ? "bg-orange-50/50 border-orange-100"
                  : "bg-emerald-50/50 border-emerald-100"
              }`}
            >
              <div className="flex items-center justify-between mb-4">
                <p
                  className={`text-xs font-bold uppercase tracking-widest ${
                    isRadio ? "text-orange-600" : "text-emerald-600"
                  }`}
                >
                  {STAGE_LABELS[stage].fr}
                </p>
                <Badge variant="outline" className="bg-white">
                  {waiting.length} en attente
                </Badge>
              </div>
              <div className="flex flex-wrap gap-2 min-h-[2.5rem]">
                {active.length === 0 ? (
                  <span className="text-sm text-slate-400">
                    Aucun patient en cours
                  </span>
                ) : (
                  active.map((t) => (
                    <span
                      key={t.id}
                      className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-white border border-slate-100 text-sm"
                    >
                      <strong className="text-slate-900">
                        {formatNumberToCode(t.number)}
                      </strong>
                      <span className="text-slate-500">
                        {t.progress.operatorName || "Poste"}
                      </span>
                    </span>
                  ))
                )}
              </div>
              <p className="mt-4 text-sm text-slate-600">
                Suivant :{" "}
                <strong>
                  {waiting[0] ? formatNumberToCode(waiting[0].number) : "--"}
                </strong>
                {waiting[0]?.progress.priorityAt && (
                  <Badge className="ml-2 text-[10px] uppercase bg-red-600 border-none">
                    Prioritaire
                  </Badge>
                )}
              </p>
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}

/**
 * Saisie d'un ticket prioritaire : le ticket choisi devient immédiatement le
 * prochain appelé dans le bloc sélectionné (avant la file FIFO).
 */
function PriorityPanel({ queueNumbers }: { queueNumbers: QueueNumber[] }) {
  const { toast } = useToast();
  const [block, setBlock] = useState<Block>("block a");
  const [input, setInput] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const priorityByBlock = (b: Block) =>
    queueNumbers
      .filter(
        (n) =>
          n.status === "waiting" &&
          n.priorityAt &&
          (n.block || "block a").toLowerCase() === b,
      )
      .sort(compareWaitingOrder);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const number = parseTicketCode(input);
    if (number == null) {
      toast({
        title: "Numéro invalide",
        description: "Saisissez un numéro (ex : 105) ou un code (ex : B05).",
        variant: "destructive",
      });
      return;
    }
    try {
      setSubmitting(true);
      await setTicketPriority(number, block);
      toast({
        title: "Priorité enregistrée",
        description: `Le ticket ${formatNumberToCode(number)} est le prochain à appeler au ${block.toUpperCase()}.`,
      });
      setInput("");
    } catch (error: any) {
      toast({
        title: "Erreur",
        description: error.message || "Impossible de définir la priorité.",
        variant: "destructive",
      });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRemove(ticket: QueueNumber) {
    try {
      await removeTicketPriority(ticket.id, ticket.block || "block a");
      toast({
        title: "Priorité retirée",
        description: `Le ticket ${formatNumberToCode(ticket.number)} reprend sa place dans la file.`,
      });
    } catch (error: any) {
      toast({
        title: "Erreur",
        description: error.message || "Impossible de retirer la priorité.",
        variant: "destructive",
      });
    }
  }

  return (
    <Card className="border-none shadow-xl shadow-indigo-900/5 bg-white overflow-hidden rounded-3xl">
      <CardHeader className="bg-red-50/50 border-b border-red-100">
        <CardTitle className="text-slate-800 text-lg flex items-center gap-2">
          <Zap className="w-4 h-4 text-red-600" />
          Priorité
        </CardTitle>
        <CardDescription>
          Le ticket saisi devient immédiatement le prochain numéro appelé dans
          le bloc choisi.
        </CardDescription>
      </CardHeader>
      <CardContent className="pt-6 space-y-6">
        <form
          onSubmit={handleSubmit}
          className="flex flex-wrap gap-3 items-end"
        >
          <div className="space-y-2">
            <Label>Bloc</Label>
            <div className="flex gap-2">
              {(
                [
                  { value: "block a", label: "Bloc A" },
                  { value: "block b", label: "Bloc B" },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setBlock(opt.value)}
                  className={`h-14 px-5 rounded-xl text-sm font-bold border transition-all uppercase ${
                    block === opt.value
                      ? opt.value === "block a"
                        ? "bg-indigo-600 text-white border-indigo-600"
                        : "bg-cyan-600 text-white border-cyan-600"
                      : "bg-white text-slate-500 border-slate-200"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
          <div className="space-y-2 flex-1 min-w-[160px]">
            <Label htmlFor="priority-number">Numéro prioritaire</Label>
            <Input
              id="priority-number"
              placeholder={
                block === "block a" ? "ex : A12 ou 12" : "ex : B05 ou 105"
              }
              value={input}
              onChange={(e) => setInput(e.target.value)}
              className="h-14 text-lg rounded-xl"
            />
          </div>
          <Button
            type="submit"
            disabled={submitting || !input.trim()}
            className="h-14 px-6 rounded-xl bg-red-600 hover:bg-red-700 text-white"
          >
            {submitting ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <>Make a priority</>
            )}
          </Button>
        </form>

        <div className="grid md:grid-cols-2 gap-4">
          {(["block a", "block b"] as const).map((b) => {
            const tickets = priorityByBlock(b);
            return (
              <div
                key={b}
                className="p-4 rounded-2xl border border-slate-100 bg-slate-50/50"
              >
                <p className="text-xs font-bold text-slate-500 uppercase tracking-widest mb-3">
                  {b === "block a" ? "Bloc A" : "Bloc B"} — Priority Cases
                  Pending
                </p>
                {tickets.length === 0 ? (
                  <p className="text-sm text-slate-400">None</p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {tickets.map((t, i) => (
                      <span
                        key={t.id}
                        className="inline-flex items-center gap-2 pl-3 pr-1 py-1 rounded-full bg-white border border-red-200 text-sm font-bold text-red-700"
                      >
                        {i === 0 && (
                          <span className="text-[10px] uppercase text-red-500">
                            Suivant / Next
                          </span>
                        )}
                        {formatNumberToCode(t.number)}
                        <button
                          type="button"
                          onClick={() => handleRemove(t)}
                          className="p-1 rounded-full text-slate-400 hover:text-red-600 hover:bg-red-50"
                          aria-label={`Retirer la priorité du ticket ${formatNumberToCode(t.number)}`}
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}

function BlockQueueList({
  label,
  color,
  numbers,
  inputValue,
  onInputChange,
  onRangeAdd,
  loading,
  assistants,
  onDelete,
}: {
  label: string;
  color: "indigo" | "cyan";
  numbers: QueueNumber[];
  inputValue: { start: string; end: string };
  onInputChange: (v: { start: string; end: string }) => void;
  onRangeAdd: () => void;
  loading: boolean;
  assistants: any[];
  onDelete: (id: string) => void;
}) {
  return (
    <Card className="border-none shadow-xl shadow-indigo-900/5 bg-white rounded-[2rem] overflow-hidden">
      <CardContent className="p-8 space-y-6">
        <div className="bg-slate-50 p-6 rounded-2xl border border-slate-100">
          <Label className="text-slate-600 font-semibold mb-3 block">
            {label} — Issue Tickets (Range)
          </Label>
          <div className="flex flex-wrap gap-3 items-end">
            <div className="flex items-center gap-2 flex-1 min-w-[200px]">
              <Input
                type="text"
                placeholder="Start"
                value={inputValue.start}
                onChange={(e) =>
                  onInputChange({ ...inputValue, start: e.target.value })
                }
                className="h-14 text-lg rounded-xl w-24"
              />
              <span className="text-slate-400 font-bold">→</span>
              <Input
                type="number"
                placeholder="End"
                value={inputValue.end}
                onChange={(e) =>
                  onInputChange({ ...inputValue, end: e.target.value })
                }
                className="h-14 text-lg rounded-xl w-24"
              />
              <Button
                variant="outline"
                onClick={onRangeAdd}
                disabled={loading}
                className="h-14 px-6 rounded-xl"
              >
                <Plus className="w-4 h-4 mr-2" /> Add Range
              </Button>
            </div>
          </div>
          <p className="text-xs text-slate-400 mt-2">
            Enter the same number in both fields to add a single ticket.
          </p>
        </div>

        <div className="space-y-4">
          <h3 className="font-bold text-slate-800 flex items-center gap-2 px-1">
            {label} — Active Numbers
            <Badge variant="outline" className="ml-2 bg-slate-50">
              {numbers.length}
            </Badge>
          </h3>
          <div className="grid sm:grid-cols-2 gap-3 max-h-[400px] overflow-y-auto pr-2">
            {numbers.map((num) => {
              const numAssistant = assistants.find(
                (a) => a.id === num.assistantId,
              );
              return (
                <div
                  key={num.id}
                  className="group flex flex-col p-4 bg-white border border-slate-100 rounded-2xl hover:shadow-md transition-all"
                >
                  <div className="flex items-center justify-between mb-3">
                    <span className="text-2xl font-black text-slate-900 tracking-tighter">
                      {formatNumberToCode(num.number)}
                    </span>

                    {/* Popup de confirmation de suppression */}
                    <AlertDialog>
                      <AlertDialogTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 text-slate-200 hover:text-red-500"
                        >
                          <Trash2 className="w-4 h-4" />
                        </Button>
                      </AlertDialogTrigger>
                      <AlertDialogContent>
                        <AlertDialogHeader>
                          <AlertDialogTitle>Confirm Deletion</AlertDialogTitle>
                          <AlertDialogDescription>
                            Are you sure you want to delete the ticket{" "}
                            <strong className="text-slate-900">
                              {formatNumberToCode(num.number)}
                            </strong>{" "}
                            ?
                          </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogCancel>Cancel</AlertDialogCancel>
                          <AlertDialogAction
                            onClick={() => onDelete(num.id)}
                            className="bg-red-600 hover:bg-red-700 text-white"
                          >
                            Delete
                          </AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                  </div>
                  <Badge
                    className={`w-fit text-[10px] uppercase font-bold py-0.5 rounded-md border-none mb-3 ${
                      num.status === "current"
                        ? "bg-green-500"
                        : num.status === "waiting"
                          ? "bg-amber-500"
                          : "bg-slate-300"
                    }`}
                  >
                    {num.status === "current"
                      ? "Serving"
                      : num.status === "waiting"
                        ? "Waiting"
                        : "Completed"}
                  </Badge>
                  {num.status === "completed" &&
                    getTicketStage(num) !== "done" && (
                      <Badge
                        variant="outline"
                        className="w-fit text-[10px] uppercase font-bold py-0.5 rounded-md mb-3"
                      >
                        → {STAGE_LABELS[getTicketStage(num)].fr}
                      </Badge>
                    )}
                  {num.status === "waiting" && num.priorityAt && (
                    <Badge className="w-fit text-[10px] uppercase font-bold py-0.5 rounded-md border-none mb-3 bg-red-600">
                      Prioritaire
                    </Badge>
                  )}
                  {numAssistant && (
                    <div className="flex items-center gap-2 mt-auto pt-2 border-t border-slate-50">
                      <Circle
                        className="w-2 h-2"
                        fill={numAssistant.color}
                        color={numAssistant.color}
                      />
                      <span className="text-[11px] font-medium text-slate-500 truncate italic">
                        {numAssistant.name}
                      </span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

export default function AdminPage() {
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();
  const [newNumberA, setNewNumberA] = useState({ start: "", end: "" });
  const [newNumberB, setNewNumberB] = useState({ start: "", end: "" });
  const queueNumbers = useQueueNumbers();
  const currentState = useQueueState();
  const users = useUsers();
  const assistants = users.filter((u) => u.role === "assistant");
  const dispatchers = users.filter((u) => u.role === "dispatching");
  const radiologyStaff = users.filter((u) => u.role === "radiology");
  const laboratoryStaff = users.filter((u) => u.role === "laboratory");
  const [loading, setLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<"dashboard" | "analytics">(
    "dashboard",
  );
  // Tickets archivés lors des resets : lus seulement si les stats sont ouvertes
  const queueHistory = useQueueHistory(activeTab === "analytics");
  const [showAssistantDialog, setShowAssistantDialog] = useState(false);

  // Rôle par défaut mis à "assistant" lors de la création
  const [newAccountRole, setNewAccountRole] = useState<StaffRole>("assistant");
  const [newAssistant, setNewAssistant] = useState({
    email: "",
    password: "",
    name: "",
    block: "block a" as Block,
    startNumber: "",
  });
  const { toast } = useToast();

  // Modification d'un compte existant
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [editForm, setEditForm] = useState({
    name: "",
    role: "assistant" as StaffRole,
    block: "block a" as Block,
    startNumber: "",
    color: "",
    isActive: true,
  });

  const isAdmin = user?.role === "admin";
  const isDispatching = user?.role === "dispatching";

  // États pour le dialogue de conflit
  const [conflictDialogOpen, setConflictDialogOpen] = useState(false);
  const [conflictNumbers, setConflictNumbers] = useState<number[]>([]);
  const [pendingRange, setPendingRange] = useState<{
    start: number;
    end: number;
    block: Block;
  } | null>(null);

  const assistantColors = [
    "#6366f1",
    "#10b981",
    "#f59e0b",
    "#ef4444",
    "#8b5cf6",
    "#ec4899",
    "#06b6d4",
    "#f97316",
  ];

  useEffect(() => {
    if (
      !authLoading &&
      (!user || (user.role !== "admin" && user.role !== "dispatching"))
    ) {
      router.push("/login");
    }
  }, [user, authLoading, router]);

  // Ajouter une plage pour un bloc donné avec gestion des conflits
  async function handleAddRange(block: Block, start: number, end: number) {
    if (isNaN(start) || isNaN(end) || start < 0 || end < 0 || start > end) {
      toast({
        title: "Invalid range",
        description: "Please enter valid numbers (start ≤ end).",
        variant: "destructive",
      });
      return;
    }

    // Numéros encore dans le circuit (enregistrement, radiologie ou labo)
    const existingInSameBlock = queueNumbers.filter(
      (n) =>
        n.block === block &&
        n.number >= start &&
        n.number <= end &&
        isTicketInCircuit(n),
    );
    if (existingInSameBlock.length > 0) {
      toast({
        title: "Some tickets already exist in this block",
        description: `The following numbers will be skipped: ${existingInSameBlock.map((n) => n.number).join(", ")}`,
        variant: "default",
      });
    }

    const otherBlock = block === "block a" ? "block b" : "block a";
    // Conflit "déplaçable" : seulement les tickets encore à l'enregistrement.
    // Un ticket déjà en Radiologie / Laboratoire n'est jamais supprimé ici ;
    // son numéro est simplement ignoré (voir addNumbersToBlock).
    const conflictingNumbers = queueNumbers
      .filter(
        (n) =>
          n.block === otherBlock &&
          n.number >= start &&
          n.number <= end &&
          getTicketStage(n) === "registration",
      )
      .map((n) => n.number);

    if (conflictingNumbers.length > 0) {
      setConflictNumbers(conflictingNumbers);
      setPendingRange({ start, end, block });
      setConflictDialogOpen(true);
      return;
    }

    await addNumbersToBlock(
      block,
      start,
      end,
      existingInSameBlock.map((n) => n.number),
    );
  }

  async function addNumbersToBlock(
    block: Block,
    start: number,
    end: number,
    skipNumbers: number[] = [],
  ) {
    try {
      setLoading(true);
      let added = 0;
      for (let num = start; num <= end; num++) {
        if (skipNumbers.includes(num)) continue;
        const alreadyExists = queueNumbers.some(
          (n) => n.number === num && isTicketInCircuit(n),
        );
        if (alreadyExists) continue;
        await addNumberToQueue(num, block);
        added++;
      }
      if (added > 0) {
        toast({
          title: "Success",
          description: `${added} ticket${added > 1 ? "s" : ""} added to ${block.toUpperCase()}.`,
        });
      } else {
        toast({
          title: "No new tickets",
          description: "All numbers in the range already exist.",
        });
      }
    } catch (error: any) {
      toast({
        title: "Error",
        description: error.message || "Could not add tickets.",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  }

  async function handleResolveConflict() {
    if (!pendingRange) return;
    const { start, end, block } = pendingRange;
    const otherBlock = block === "block a" ? "block b" : "block a";

    try {
      setLoading(true);
      setConflictDialogOpen(false);

      const conflictingItems = queueNumbers.filter(
        (n) =>
          n.block === otherBlock &&
          n.number >= start &&
          n.number <= end &&
          getTicketStage(n) === "registration",
      );

      for (const item of conflictingItems) {
        await deleteQueueNumber(item.id);
      }

      const remainingNumbers = queueNumbers.filter(
        (n) => !conflictingItems.some((c) => c.id === n.id),
      );

      let added = 0;
      for (let num = start; num <= end; num++) {
        // Ignore aussi les numéros encore en Radiologie / Laboratoire
        const alreadyExists = remainingNumbers.some(
          (n) => n.number === num && isTicketInCircuit(n),
        );
        if (!alreadyExists) {
          await addNumberToQueue(num, block);
          added++;
        }
      }

      toast({
        title: "Conflict Resolved",
        description: `${added} ticket${added > 1 ? "s" : ""} déplacé${added > 1 ? "s" : ""} moved to ${block.toUpperCase()}.`,
      });
    } catch (error: any) {
      toast({
        title: "Erreur",
        description: error.message || "Unable to resolve the conflict.",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
      setPendingRange(null);
    }
  }

  function handleCancelConflict() {
    setConflictDialogOpen(false);
    setPendingRange(null);
  }

  function handleAddRangeFromInput(
    block: Block,
    input: { start: string; end: string },
  ) {
    const start = parseInt(input.start);
    const end = parseInt(input.end);
    if (isNaN(start) || isNaN(end)) {
      toast({
        title: "Invalid numbers",
        description: "Please enter valid numbers.",
        variant: "destructive",
      });
      return;
    }
    handleAddRange(block, start, end);
  }

  async function handleDelete(id: string) {
    try {
      await deleteQueueNumber(id);
      toast({ title: "Deleted", description: "Number removed" });
    } catch (error: any) {
      toast({
        title: "Error",
        description: "Deletion failed",
        variant: "destructive",
      });
    }
  }

  async function handleDeleteAssistant(id: string) {
    try {
      await deleteAssistant(id);
      toast({ title: "Deleted", description: "Account removed" });
    } catch (error: any) {
      toast({
        title: "Error",
        description:
          error?.code === "permission-denied"
            ? "Permission denied: update the Firestore rules (see FIREBASE_SETUP.md)."
            : "Deletion failed",
        variant: "destructive",
      });
    }
  }

  function openEditDialog(account: User) {
    setEditingUser(account);
    setEditForm({
      name: account.name,
      role: account.role === "admin" ? "assistant" : account.role,
      block:
        (account.block || "block a").toLowerCase() === "block b"
          ? "block b"
          : "block a",
      startNumber:
        account.startNumber !== undefined ? String(account.startNumber) : "",
      color: account.color || assistantColors[0],
      isActive: account.isActive !== false,
    });
  }

  async function handleUpdateAssistant() {
    if (!editingUser) return;
    if (!editForm.name.trim()) {
      toast({
        title: "Required field",
        description: "Name cannot be empty.",
        variant: "destructive",
      });
      return;
    }
    const parsedStart = parseInt(editForm.startNumber);
    const startNumber = !isNaN(parsedStart)
      ? parsedStart
      : editForm.block === "block b"
        ? 100
        : 0;
    if (startNumber < 0) {
      toast({
        title: "Invalid number",
        description: "Starting number must be positive.",
        variant: "destructive",
      });
      return;
    }
    try {
      setLoading(true);
      await updateUserAccount(editingUser.id, {
        name: editForm.name.trim(),
        role: editForm.role,
        color: editForm.color,
        isActive: editForm.isActive,
        ...(editForm.role === "assistant"
          ? { block: editForm.block, startNumber }
          : {}),
      });
      setEditingUser(null);
      toast({ title: "Success", description: "Account updated successfully" });
    } catch (error: any) {
      toast({
        title: "Error",
        description:
          error?.code === "permission-denied"
            ? "Permission denied: update the Firestore rules (see FIREBASE_SETUP.md)."
            : "Update failed",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  }

  async function handleReset() {
    if (
      confirm(
        "Are you sure? This will clear every queue (both registration blocks, radiology and laboratory). Statistics are kept.",
      )
    ) {
      try {
        setLoading(true);
        await resetQueue();
        toast({ title: "Reset Complete" });
      } catch (error: any) {
        toast({
          title: "Error",
          description: "Reset failed",
          variant: "destructive",
        });
      } finally {
        setLoading(false);
      }
    }
  }

  async function handleCreateAssistant() {
    if (!newAssistant.email || !newAssistant.password || !newAssistant.name)
      return;
    try {
      setLoading(true);
      const color = assistantColors[assistants.length % assistantColors.length];
      const startNumber = newAssistant.startNumber
        ? parseInt(newAssistant.startNumber)
        : newAssistant.block === "block b"
          ? 100
          : 0;

      await createAssistantAccount(
        newAssistant.email,
        newAssistant.password,
        newAssistant.name,
        color,
        startNumber,
        newAccountRole,
      );

      setNewAssistant({
        email: "",
        password: "",
        name: "",
        block: "block a",
        startNumber: "",
      });
      setNewAccountRole("assistant"); // Réinitialisation par défaut
      setShowAssistantDialog(false);
      toast({ title: "Success", description: "Account created successfully" });
    } catch (error: any) {
      const messages: Record<string, string> = {
        "auth/email-already-in-use": "This email is already in use",
        "auth/invalid-email": "Invalid email address",
        "auth/weak-password": "Password must be at least 6 characters",
      };
      toast({
        title: "Error",
        description: messages[error?.code] || "Account creation failed",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  }

  async function handleLogout() {
    await signOut();
    router.push("/login");
  }

  if (authLoading || !user) {
    return (
      <div className="min-h-screen bg-slate-900 flex items-center justify-center">
        <Loader2 className="w-10 h-10 text-indigo-500 animate-spin" />
      </div>
    );
  }

  const numbersA = queueNumbers.filter(
    (n) => (n.block || "block a").toLowerCase() === "block a",
  );
  const numbersB = queueNumbers.filter(
    (n) => (n.block || "").toLowerCase() === "block b",
  );
  const assistantsA = assistants.filter(
    (a) => (a.block || "block a").toLowerCase() === "block a",
  );
  const assistantsB = assistants.filter(
    (a) => (a.block || "").toLowerCase() === "block b",
  );
  const currentAssistantA = assistants.find(
    (a) => a.id === currentState?.currentAssistantIdA,
  );
  const currentAssistantB = assistants.find(
    (a) => a.id === currentState?.currentAssistantIdB,
  );

  function BlockStatusCard({
    label,
    color,
    currentNumber,
    nextNumber,
    currentAssistant,
  }: {
    label: string;
    color: "indigo" | "cyan";
    currentNumber: number | null | undefined;
    nextNumber: number | null | undefined;
    currentAssistant?: User;
  }) {
    const bg = color === "indigo" ? "bg-indigo-50/50" : "bg-cyan-50/50";
    const border = color === "indigo" ? "border-indigo-100" : "border-cyan-100";
    const text = color === "indigo" ? "text-indigo-900" : "text-cyan-900";
    const accent = color === "indigo" ? "text-indigo-600" : "text-cyan-600";
    return (
      <div
        className={`text-center p-8 ${bg} rounded-[2rem] border ${border} relative overflow-hidden`}
      >
        <div className="absolute top-0 right-0 p-4 opacity-10">
          <Hash size={80} />
        </div>
        <p
          className={`text-xs font-bold ${accent} uppercase tracking-widest mb-1`}
        >
          {label} — Serving Now
        </p>
        <p className={`text-7xl font-black ${text} mb-4 tracking-tighter`}>
          {currentNumber != null ? formatNumberToCode(currentNumber) : "—"}
        </p>
        {currentAssistant && (
          <Badge
            variant="secondary"
            className="px-4 py-1.5 rounded-full bg-white shadow-sm border-slate-100 text-slate-700"
          >
            <Circle
              className="w-2 h-2 mr-2"
              fill={currentAssistant.color}
              color={currentAssistant.color}
            />
            {currentAssistant.name}
          </Badge>
        )}
        <div className="flex items-center justify-center mt-4 p-4 bg-white/70 rounded-2xl border border-white">
          <div>
            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">
              Next Up
            </p>
            <p className="text-xl font-bold text-slate-700">
              {nextNumber != null ? formatNumberToCode(nextNumber) : "--"}
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#f8fafc] p-4 md:p-10">
      <div className="max-w-6xl mx-auto space-y-8">
        {/* Header */}
        <div className="flex items-center justify-between flex-wrap gap-4 bg-white p-6 rounded-2xl shadow-sm border border-slate-100 sticky z-50 top-0 left-0">
          <div className="flex items-center gap-4">
            <div className="bg-indigo-600 p-3 rounded-xl shadow-lg shadow-indigo-200">
              <LayoutDashboard className="text-white w-6 h-6" />
            </div>
            <div>
              <h1 className="text-2xl font-bold text-slate-900">
                Admin Command Center
              </h1>
              <p className="text-slate-500 text-sm">
                Welcome back, {user.name}{" "}
                <span className="text-xs font-normal opacity-75">
                  ({user.role})
                </span>
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <Button
              variant="outline"
              onClick={() => window.open("/display", "_blank")}
              className="rounded-xl"
            >
              <Monitor className="w-4 h-4 mr-2" /> Public Screen
            </Button>
            <Button
              variant="ghost"
              onClick={handleLogout}
              className="text-red-500 hover:bg-red-50 rounded-xl"
            >
              <LogOut className="w-4 h-4 mr-2" /> Sign Out
            </Button>
          </div>
        </div>

        {/* Onglets de Navigation */}
        <div className="flex gap-2 bg-white p-1.5 rounded-2xl w-fit border border-slate-100 shadow-sm">
          <button
            onClick={() => setActiveTab("dashboard")}
            className={`flex items-center gap-2 px-6 py-2.5 rounded-xl text-sm font-bold transition-all ${
              activeTab === "dashboard"
                ? "bg-indigo-600 text-white shadow-lg shadow-indigo-100"
                : "text-slate-500 hover:bg-slate-50"
            }`}
          >
            <LayoutDashboard className="w-4 h-4" />
            Dashboard
          </button>
          <button
            onClick={() => setActiveTab("analytics")}
            className={`flex items-center gap-2 px-6 py-2.5 rounded-xl text-sm font-bold transition-all ${
              activeTab === "analytics"
                ? "bg-indigo-600 text-white shadow-lg shadow-indigo-100"
                : "text-slate-500 hover:bg-slate-50"
            }`}
          >
            <BarChart3 className="w-4 h-4" />
            Statistics
          </button>
        </div>

        {activeTab === "dashboard" ? (
          <>
            {/* Live Status */}
            <Card className="border-none shadow-xl shadow-indigo-900/5 bg-white overflow-hidden rounded-3xl">
              <CardHeader className="bg-slate-50/50 border-b border-slate-100">
                <CardTitle className="text-slate-800 text-lg flex items-center gap-2">
                  <Circle className="w-2 h-2 fill-green-500 text-green-500" />
                  Live Status — Both Blocks
                </CardTitle>
              </CardHeader>
              <CardContent className="pt-8">
                <div className="grid md:grid-cols-2 gap-6">
                  <BlockStatusCard
                    label="Block A"
                    color="indigo"
                    currentNumber={currentState?.currentNumberA}
                    nextNumber={currentState?.nextNumberA}
                    currentAssistant={currentAssistantA}
                  />
                  <BlockStatusCard
                    label="Block B"
                    color="cyan"
                    currentNumber={currentState?.currentNumberB}
                    nextNumber={currentState?.nextNumberB}
                    currentAssistant={currentAssistantB}
                  />
                </div>
              </CardContent>
            </Card>

            <StageOverview queueNumbers={queueNumbers} />

            {/* Priorité — admin et dispatching */}
            <PriorityPanel queueNumbers={queueNumbers} />

            {/* Team Management — CACHÉ POUR LES DISPATCHERS */}
            {isAdmin && (
              <Card className="border-none shadow-xl shadow-indigo-900/5 bg-white rounded-3xl">
                <CardHeader className="flex flex-row items-center justify-between border-b border-slate-50 pb-6">
                  <div>
                    <CardTitle className="text-slate-800">
                      Team Management
                    </CardTitle>
                    <CardDescription>
                      Manage your accounts per block & system roles
                    </CardDescription>
                  </div>
                  <Dialog
                    open={showAssistantDialog}
                    onOpenChange={setShowAssistantDialog}
                  >
                    <DialogTrigger asChild>
                      <Button className="bg-indigo-600 hover:bg-indigo-700 rounded-xl shadow-md">
                        <UserPlus className="w-4 h-4 mr-2" /> New Account
                      </Button>
                    </DialogTrigger>
                    <DialogContent className="rounded-[2rem]">
                      <DialogHeader>
                        <DialogTitle>Add New Account</DialogTitle>
                        <DialogDescription>
                          Create an access account for staff members.
                        </DialogDescription>
                      </DialogHeader>
                      <div className="space-y-4 pt-4">
                        <div className="space-y-2">
                          <Label>Account Role</Label>
                          <div className="flex gap-2">
                            {STAFF_ROLES.map(
                              (r) => (
                                <button
                                  key={r}
                                  type="button"
                                  onClick={() => setNewAccountRole(r)}
                                  className={`flex-1 py-2.5 rounded-xl text-xs font-bold border transition-all uppercase ${
                                    newAccountRole === r
                                      ? "bg-indigo-900 text-white border-indigo-900"
                                      : "bg-white text-slate-500 border-slate-200"
                                  }`}
                                >
                                  {ROLE_LABELS[r]}
                                </button>
                              ),
                            )}
                          </div>
                        </div>
                        <div className="space-y-2">
                          <Label htmlFor="name">Full Name</Label>
                          <Input
                            id="name"
                            placeholder="Name"
                            value={newAssistant.name}
                            onChange={(e) =>
                              setNewAssistant({
                                ...newAssistant,
                                name: e.target.value,
                              })
                            }
                          />
                        </div>
                        <div className="space-y-2">
                          <Label htmlFor="email">Email Address</Label>
                          <Input
                            id="email"
                            type="email"
                            placeholder="email@clinic.com"
                            value={newAssistant.email}
                            onChange={(e) =>
                              setNewAssistant({
                                ...newAssistant,
                                email: e.target.value,
                              })
                            }
                          />
                        </div>
                        <div className="space-y-2">
                          <Label htmlFor="password">Security Password</Label>
                          <Input
                            id="password"
                            type="password"
                            placeholder="Min. 6 chars"
                            value={newAssistant.password}
                            onChange={(e) =>
                              setNewAssistant({
                                ...newAssistant,
                                password: e.target.value,
                              })
                            }
                          />
                        </div>
                        {newAccountRole === "assistant" && (
                          <>
                            <div className="space-y-2">
                              <Label>Block Assignment</Label>
                              <div className="flex gap-2">
                                {(["block a", "block b"] as Block[]).map(
                                  (b) => (
                                    <button
                                      key={b}
                                      type="button"
                                      onClick={() =>
                                        setNewAssistant({
                                          ...newAssistant,
                                          block: b,
                                        })
                                      }
                                      className={`flex-1 py-3 rounded-xl text-sm font-bold border transition-all ${
                                        newAssistant.block === b
                                          ? "bg-indigo-600 text-white border-indigo-600"
                                          : "bg-white text-slate-500 border-slate-200"
                                      }`}
                                    >
                                      {b.toUpperCase()}
                                    </button>
                                  ),
                                )}
                              </div>
                            </div>
                            <div className="space-y-2">
                              <Label htmlFor="startNumber">
                                Starting Number (optional)
                              </Label>
                              <Input
                                id="startNumber"
                                type="number"
                                placeholder={
                                  newAssistant.block === "block b"
                                    ? "e.g. 100"
                                    : "e.g. 0"
                                }
                                value={newAssistant.startNumber}
                                onChange={(e) =>
                                  setNewAssistant({
                                    ...newAssistant,
                                    startNumber: e.target.value,
                                  })
                                }
                              />
                            </div>
                          </>
                        )}
                        <Button
                          onClick={handleCreateAssistant}
                          disabled={loading}
                          className="w-full bg-indigo-600 rounded-xl py-6 text-lg"
                        >
                          {loading ? (
                            <Loader2 className="animate-spin" />
                          ) : (
                            "Verify & Create Account"
                          )}
                        </Button>
                      </div>
                    </DialogContent>
                  </Dialog>
                </CardHeader>
                <CardContent className="pt-6">
                  <div className="grid md:grid-cols-3 gap-8">
                    {[
                      {
                        title: "Block A Team",
                        accent: "text-indigo-600",
                        list: assistantsA,
                        empty: "No assistants assigned yet",
                      },
                      {
                        title: "Block B Team",
                        accent: "text-cyan-600",
                        list: assistantsB,
                        empty: "No assistants assigned yet",
                      },
                      {
                        title: "Dispatching",
                        accent: "text-amber-600",
                        list: dispatchers,
                        empty: "No dispatching accounts yet",
                      },
                      {
                        title: "Radiologie",
                        accent: "text-orange-600",
                        list: radiologyStaff,
                        empty: "Aucun poste radiologie",
                      },
                      {
                        title: "Laboratoire",
                        accent: "text-emerald-600",
                        list: laboratoryStaff,
                        empty: "Aucun poste laboratoire",
                      },
                    ].map((group) => (
                      <div key={group.title}>
                        <h4
                          className={`text-xs font-bold ${group.accent} uppercase tracking-widest mb-3 px-1`}
                        >
                          {group.title}
                          <Badge variant="outline" className="ml-2 bg-slate-50">
                            {group.list.length}
                          </Badge>
                        </h4>
                        <div className="space-y-3 max-h-[320px] overflow-y-auto pr-2">
                          {group.list.map((account) => (
                            <AssistantRow
                              key={account.id}
                              assistant={account}
                              onEdit={() => openEditDialog(account)}
                              onDelete={() => handleDeleteAssistant(account.id)}
                            />
                          ))}
                          {group.list.length === 0 && (
                            <p className="text-sm text-slate-400 px-1">
                              {group.empty}
                            </p>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>
            )}

            {/* Dialogue de modification d'un compte */}
            <Dialog
              open={editingUser !== null}
              onOpenChange={(open) => !open && setEditingUser(null)}
            >
              <DialogContent className="rounded-[2rem]">
                <DialogHeader>
                  <DialogTitle>Edit Account</DialogTitle>
                  <DialogDescription>
                    {editingUser?.email} — email and password cannot be changed
                    here.
                  </DialogDescription>
                </DialogHeader>
                <div className="space-y-4 pt-4">
                  <div className="space-y-2">
                    <Label>Account Role</Label>
                    <div className="flex gap-2">
                      {STAFF_ROLES.map((r) => (
                        <button
                          key={r}
                          type="button"
                          onClick={() => setEditForm({ ...editForm, role: r })}
                          className={`flex-1 py-2.5 rounded-xl text-xs font-bold border transition-all uppercase ${
                            editForm.role === r
                              ? "bg-indigo-900 text-white border-indigo-900"
                              : "bg-white text-slate-500 border-slate-200"
                          }`}
                        >
                          {ROLE_LABELS[r]}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="edit-name">Full Name</Label>
                    <Input
                      id="edit-name"
                      value={editForm.name}
                      onChange={(e) =>
                        setEditForm({ ...editForm, name: e.target.value })
                      }
                    />
                  </div>
                  {editForm.role === "assistant" && (
                    <>
                      <div className="space-y-2">
                        <Label>Block Assignment</Label>
                        <div className="flex gap-2">
                          {(["block a", "block b"] as Block[]).map((b) => (
                            <button
                              key={b}
                              type="button"
                              onClick={() =>
                                setEditForm({ ...editForm, block: b })
                              }
                              className={`flex-1 py-3 rounded-xl text-sm font-bold border transition-all ${
                                editForm.block === b
                                  ? "bg-indigo-600 text-white border-indigo-600"
                                  : "bg-white text-slate-500 border-slate-200"
                              }`}
                            >
                              {b.toUpperCase()}
                            </button>
                          ))}
                        </div>
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="edit-startNumber">
                          Starting Number
                        </Label>
                        <Input
                          id="edit-startNumber"
                          type="number"
                          placeholder={
                            editForm.block === "block b" ? "e.g. 100" : "e.g. 0"
                          }
                          value={editForm.startNumber}
                          onChange={(e) =>
                            setEditForm({
                              ...editForm,
                              startNumber: e.target.value,
                            })
                          }
                        />
                      </div>
                    </>
                  )}
                  <div className="space-y-2">
                    <Label>Profile Color</Label>
                    <div className="flex flex-wrap gap-2">
                      {assistantColors.map((c) => (
                        <button
                          key={c}
                          type="button"
                          aria-label={c}
                          onClick={() => setEditForm({ ...editForm, color: c })}
                          className={`w-8 h-8 rounded-full border-2 transition-all ${
                            editForm.color === c
                              ? "border-slate-900 scale-110"
                              : "border-transparent"
                          }`}
                          style={{ backgroundColor: c }}
                        />
                      ))}
                    </div>
                  </div>
                  <div className="space-y-2">
                    <Label>Account Status</Label>
                    <div className="flex gap-2">
                      {[
                        { value: true, label: "Active" },
                        { value: false, label: "Disabled" },
                      ].map((opt) => (
                        <button
                          key={opt.label}
                          type="button"
                          onClick={() =>
                            setEditForm({ ...editForm, isActive: opt.value })
                          }
                          className={`flex-1 py-2.5 rounded-xl text-xs font-bold border transition-all uppercase ${
                            editForm.isActive === opt.value
                              ? opt.value
                                ? "bg-green-600 text-white border-green-600"
                                : "bg-red-600 text-white border-red-600"
                              : "bg-white text-slate-500 border-slate-200"
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                    <p className="text-xs text-slate-400">
                      A disabled account is signed out and cannot log in.
                    </p>
                  </div>
                  <Button
                    onClick={handleUpdateAssistant}
                    disabled={loading}
                    className="w-full bg-indigo-600 rounded-xl py-6 text-lg"
                  >
                    {loading ? (
                      <Loader2 className="animate-spin" />
                    ) : (
                      "Save Changes"
                    )}
                  </Button>
                </div>
              </DialogContent>
            </Dialog>

            {/* Ticket Format Documentation */}
            <div className="mb-6 p-5 rounded-2xl bg-indigo-50 border border-indigo-100">
              <h3 className="text-sm font-bold text-indigo-900 uppercase tracking-wider mb-3">
                Ticket Numbering System
              </h3>
              <div className="space-y-2 text-sm text-slate-700">
                <p>
                  <span className="font-bold text-indigo-700">A</span> : Tickets
                  from <span className="font-semibold">0 - 99</span>
                </p>
                <p>
                  <span className="font-bold text-indigo-700">B</span> : Tickets
                  from <span className="font-semibold">100 - 199</span>
                </p>
                <p>
                  <span className="font-bold text-indigo-700">C</span> : Tickets
                  from <span className="font-semibold">200 - 299</span>
                </p>
                <p>
                  <span className="font-bold text-indigo-700">D</span> : Tickets
                  from <span className="font-semibold">300 - 399</span>
                </p>
                <p>
                  <span className="font-bold text-indigo-700">E</span> : Tickets
                  from <span className="font-semibold">400 - 499</span>
                </p>
              </div>
            </div>

            {/* Queue Operations */}
            <div className="grid lg:grid-cols-2 gap-6">
              <BlockQueueList
                label="Bloc A"
                color="indigo"
                numbers={numbersA}
                inputValue={newNumberA}
                onInputChange={setNewNumberA}
                onRangeAdd={() =>
                  handleAddRangeFromInput("block a", newNumberA)
                }
                loading={loading}
                assistants={assistants}
                onDelete={handleDelete}
              />
              <BlockQueueList
                label="Bloc B"
                color="cyan"
                numbers={numbersB}
                inputValue={newNumberB}
                onInputChange={setNewNumberB}
                onRangeAdd={() =>
                  handleAddRangeFromInput("block b", newNumberB)
                }
                loading={loading}
                assistants={assistants}
                onDelete={handleDelete}
              />
            </div>

            {/* Reset global caché pour dispatching */}
            <div className="flex justify-end">
              <Button
                variant="outline"
                onClick={handleReset}
                disabled={loading}
                className="h-12 px-8 bg-red-600 hover:bg-red-700 text-white rounded-xl"
              >
                <RotateCcw className="w-4 h-4 mr-2" /> Reset Entire Queue
              </Button>
            </div>
          </>
        ) : (
          <div className="animate-in fade-in slide-in-from-bottom-4 duration-500">
            <AnalyticsPanel
              queueNumbers={[...queueHistory, ...queueNumbers]}
              assistants={assistants}
            />
          </div>
        )}
      </div>
      <p className="text-center mt-10 text-gray-900 text-xs">
        &copy; {new Date().getFullYear()} - International Organization for
        Migration
      </p>

      {/* Dialogue de conflit */}
      <AlertDialog
        open={conflictDialogOpen}
        onOpenChange={setConflictDialogOpen}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2 text-red-600">
              <AlertTriangle className="w-5 h-5" />
              Conflict Detected
            </AlertDialogTitle>
            <AlertDialogDescription>
              The following ticket numbers already exist in the other block:
              <div className="mt-2 p-3 bg-red-50 rounded-lg border border-red-200">
                <p className="font-mono text-lg font-bold text-red-700">
                  {conflictNumbers.join(", ")}
                </p>
              </div>
              <p className="mt-2">
                Would you like to remove them from the other block ?
              </p>
              <p className="text-sm text-slate-500 mt-1">
                Range : {pendingRange?.start} → {pendingRange?.end} in{" "}
                {pendingRange?.block?.toUpperCase()}
              </p>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={handleCancelConflict}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={handleResolveConflict}
              className="bg-red-600 hover:bg-red-700"
            >
              Remove
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function AssistantRow({
  assistant,
  onEdit,
  onDelete,
}: {
  assistant: User;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const inactive = assistant.isActive === false;
  return (
    <div
      className={`flex items-center justify-between p-4 bg-slate-50/50 border border-slate-100 rounded-2xl hover:border-indigo-200 group ${
        inactive ? "opacity-60" : ""
      }`}
    >
      <div className="flex items-center gap-4 min-w-0">
        <div
          className="w-10 h-10 shrink-0 rounded-full flex items-center justify-center text-white font-bold"
          style={{ backgroundColor: assistant.color || "#94a3b8" }}
        >
          {assistant.name?.charAt(0)}
        </div>
        <div className="min-w-0">
          <p className="font-semibold text-slate-800 leading-tight truncate">
            {assistant.name}
            {inactive && (
              <Badge className="ml-2 text-[9px] uppercase bg-red-100 text-red-600 border-none hover:bg-red-100">
                Disabled
              </Badge>
            )}
          </p>
          <p className="text-xs text-slate-500 truncate">{assistant.email}</p>
        </div>
      </div>
      <div className="flex items-center shrink-0">
        <Button
          variant="ghost"
          size="icon"
          onClick={onEdit}
          className="text-slate-300 hover:text-indigo-600"
        >
          <Pencil className="w-4 h-4" />
        </Button>
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              className="text-slate-300 hover:text-red-500"
            >
              <Trash2 className="w-4 h-4" />
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Delete Account</AlertDialogTitle>
              <AlertDialogDescription>
                Are you sure you want to delete the account of{" "}
                <strong className="text-slate-900">{assistant.name}</strong> (
                {assistant.email})? This action cannot be undone.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction
                onClick={onDelete}
                className="bg-red-600 hover:bg-red-700 text-white"
              >
                Delete
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </div>
  );
}
