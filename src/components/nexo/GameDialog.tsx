import { CloudUpload, FolderOpen } from "lucide-react";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { getRomFolderId, type GameSystem } from "@/data/systems";
import { useCloudSync } from "@/lib/cloud-sync";
import { consoleStyle } from "@/lib/console-theme";
import { formatBytes, getDesktopBridge } from "@/lib/desktop-bridge";
import { fileBaseName, SCREENSHOT_SLOTS, type Game, type GameDraft } from "@/lib/library-core";
import { getAllowedRomExtensions } from "@/lib/rom-folder-scan";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  system: GameSystem;
  game?: Game | null | undefined;
  onSave: (draft: GameDraft) => void;
  onDelete?: (() => void) | undefined;
}

export function GameDialog({ open, onOpenChange, system, game, onSave, onDelete }: Props) {
  const bridge = useMemo(() => getDesktopBridge(), []);
  const { isConnected, uploadGameRomToCloud } = useCloudSync();
  const romFolderId = getRomFolderId(system);
  const [title, setTitle] = useState("");
  const [year, setYear] = useState("");
  const [genre, setGenre] = useState("");
  const [romPath, setRomPath] = useState("");
  const [romFileName, setRomFileName] = useState("");
  const [romUrl, setRomUrl] = useState("");
  const [romSizeBytes, setRomSizeBytes] = useState<number | undefined>(undefined);
  const [uploadToDrive, setUploadToDrive] = useState(false);
  const [uploadingPct, setUploadingPct] = useState<number | null>(null);
  const [coverUrl, setCoverUrl] = useState("");
  const [mediaUrl, setMediaUrl] = useState("");
  const [shots, setShots] = useState<string[]>(() => SCREENSHOT_SLOTS.map(() => ""));
  const [visibleShotSlots, setVisibleShotSlots] = useState<number>(2);
  const [isHack, setIsHack] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!open) return;
    setTitle(game?.title ?? "");
    setYear(game?.year ? String(game.year) : "");
    setGenre(game?.genre ?? "");
    const existingLocal = game?.localRomPath ?? game?.romPath ?? "";
    setRomPath(existingLocal);
    setRomFileName(game?.romFileName ?? (existingLocal ? fileBaseName(existingLocal) : ""));
    setRomUrl(game?.romUrl ?? "");
    setRomSizeBytes(game?.fileSize ?? game?.romSizeBytes);
    setUploadToDrive(false);
    setUploadingPct(null);
    setCoverUrl(game?.coverUrl ?? "");
    setMediaUrl(game?.mediaUrl ?? "");
    const initialShots = SCREENSHOT_SLOTS.map((_, i) => game?.screenshots?.[i] ?? "");
    setShots(initialShots);
    const highestFilled = initialShots.reduce((max, s, idx) => (s.trim() ? idx : max), -1);
    setVisibleShotSlots(Math.min(SCREENSHOT_SLOTS.length, Math.max(2, highestFilled + 1)));
    setIsHack(Boolean(game?.isHack));
    setError(null);
    setConfirmDelete(false);
  }, [open, game]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setError("Dê um nome ao jogo.");
      return;
    }

    let driveFileId = game?.driveFileId;
    let finalSize = romSizeBytes;
    const cleanLocal = romPath.trim() || undefined;
    const cleanFileName = romFileName.trim() || (cleanLocal ? fileBaseName(cleanLocal) : undefined);

    if (uploadToDrive && isConnected && cleanLocal && cleanFileName) {
      try {
        setUploadingPct(5);
        const uploaded = await uploadGameRomToCloud(romFolderId, cleanFileName, cleanLocal, (pct) =>
          setUploadingPct(pct),
        );
        driveFileId = uploaded.driveFileId;
        if (!finalSize) finalSize = uploaded.sizeBytes;
        toast("Cópia enviada para o Google Drive", {
          description: `/SAUDADES/roms/${romFolderId}/${cleanFileName}`,
        });
      } catch (err) {
        setUploadingPct(null);
        setError(err instanceof Error ? err.message : "Falha ao enviar ROM para o Google Drive.");
        return;
      }
    }

    const source =
      cleanLocal && driveFileId
        ? "both"
        : driveFileId
          ? "drive"
          : cleanLocal
            ? "local"
            : game?.source;

    const prevLocal = game?.localRomPath ?? game?.romPath ?? "";
    const romChanged = (cleanLocal ?? "") !== prevLocal;
    const hasFileNow = Boolean(cleanLocal || driveFileId || romUrl.trim());

    onSave({
      title,
      year: year ? Number(year) : undefined,
      genre,
      romPath: cleanLocal,
      localRomPath: cleanLocal,
      romFileName: cleanFileName,
      driveFileId,
      source,
      romUrl,
      romSizeBytes: finalSize,
      fileSize: finalSize,
      saveSyncStatus: game?.saveSyncStatus,
      verificationStatus: romChanged ? undefined : game?.verificationStatus,
      verifiedSource: romChanged ? undefined : game?.verifiedSource,
      officialName: romChanged ? undefined : game?.officialName,
      region: romChanged ? undefined : game?.region,
      crc32: romChanged ? undefined : game?.crc32,
      sha1: romChanged ? undefined : game?.sha1,
      isHack: isHack ? true : game?.isHack === true ? false : game?.isHack,
      availability: hasFileNow ? "available" : undefined,
      coverUrl,
      mediaUrl,
      screenshots: shots,
      synopsis: game?.synopsis,
      developer: game?.developer,
      publisher: game?.publisher,
      players: game?.players,
    });
    setUploadingPct(null);
    onOpenChange(false);
  };

  const canUploadRom = Boolean(isConnected && romPath.trim());

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        style={consoleStyle(system)}
        className="max-h-[92dvh] overflow-y-auto border-brand/40 bg-popover"
      >
        <form onSubmit={(e) => void submit(e)} className="grid gap-5">
          <DialogHeader>
            <DialogTitle className="font-display text-2xl uppercase tracking-wider">
              {game ? "Editar jogo" : "Adicionar jogo"}
            </DialogTitle>
            <DialogDescription>{system.name}</DialogDescription>
          </DialogHeader>

          <div className="grid gap-2">
            <Label htmlFor="game-title">Nome</Label>
            <Input
              id="game-title"
              autoFocus
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ex.: Super Mario World"
              maxLength={120}
            />
            {error && <p className="text-sm text-destructive">{error}</p>}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label htmlFor="game-year">Ano</Label>
              <Input
                id="game-year"
                type="number"
                inputMode="numeric"
                min={1970}
                max={2100}
                value={year}
                onChange={(e) => setYear(e.target.value)}
                placeholder="1990"
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="game-genre">Gênero</Label>
              <Input
                id="game-genre"
                value={genre}
                onChange={(e) => setGenre(e.target.value)}
                placeholder="Plataforma"
                maxLength={40}
              />
            </div>
          </div>

          <div className="grid gap-3 rounded-lg border border-border p-3">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="game-rom-path">Arquivo ROM / ISO (PC Local)</Label>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={uploadingPct !== null}
                onClick={async () => {
                  const picked = await bridge.pickRomFile(
                    system.id,
                    getAllowedRomExtensions(system.id),
                  );
                  if (!picked) return;
                  setRomPath(picked.path);
                  setRomFileName(picked.name);
                  setRomSizeBytes(picked.sizeBytes);
                  if (!title.trim()) {
                    setTitle(picked.name.replace(/\.[^.]+$/, ""));
                  }
                }}
              >
                <FolderOpen className="h-3.5 w-3.5" />
                Selecionar arquivo
              </Button>
            </div>
            <Input
              id="game-rom-path"
              value={romPath}
              onChange={(e) => {
                setRomPath(e.target.value);
                setRomFileName(fileBaseName(e.target.value));
              }}
              placeholder={bridge.isElectron ? "C:\\Roms\\jogo.iso" : "cache/roms/jogo.zip"}
            />
            {romSizeBytes !== undefined && romSizeBytes > 0 && (
              <p className="text-[11px] text-muted-foreground tabular-nums">
                Tamanho detectado: {formatBytes(romSizeBytes)}
                {game?.driveFileId ? " · Já disponível no Google Drive" : ""}
              </p>
            )}

            {canUploadRom && (
              <label className="flex cursor-pointer items-center gap-2.5 rounded-md border border-brand/30 bg-brand/5 px-3 py-2 text-xs text-foreground">
                <input
                  type="checkbox"
                  checked={uploadToDrive}
                  onChange={(e) => setUploadToDrive(e.target.checked)}
                  disabled={uploadingPct !== null}
                  className="h-4 w-4 rounded border-border accent-[var(--brand)]"
                />
                <CloudUpload className="h-4 w-4 shrink-0 text-brand" />
                <span>
                  Enviar cópia deste jogo também para o Google Drive (/SAUDADES/roms/{romFolderId}/)
                </span>
              </label>
            )}

            {uploadingPct !== null && (
              <div className="grid gap-1.5">
                <div className="flex items-center justify-between text-[11px] text-muted-foreground tabular-nums">
                  <span>Enviando ROM para o Google Drive...</span>
                  <span>{uploadingPct}%</span>
                </div>
                <Progress value={uploadingPct} className="h-1.5 bg-secondary" />
              </div>
            )}

            <div className="grid gap-1.5">
              <Label htmlFor="game-rom-url">
                URL remota / nuvem para download em cache (opcional)
              </Label>
              <Input
                id="game-rom-url"
                type="url"
                value={romUrl}
                onChange={(e) => setRomUrl(e.target.value)}
                placeholder="https://…"
              />
            </div>

            <label className="flex cursor-pointer items-center gap-2.5 rounded-md border border-border bg-background/60 px-3 py-2 text-xs text-foreground">
              <input
                type="checkbox"
                checked={isHack}
                onChange={(e) => setIsHack(e.target.checked)}
                className="h-4 w-4 rounded border-border accent-[var(--brand)]"
              />
              <span>Marcar como Hack / Tradução PT-BR / Fanmade (exibir na aba Hacks)</span>
            </label>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="grid gap-2">
              <Label htmlFor="game-cover">Link da capa (opcional)</Label>
              <Input
                id="game-cover"
                type="url"
                value={coverUrl}
                onChange={(e) => setCoverUrl(e.target.value)}
                placeholder="https://…"
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="game-media">
                Mídia física ({system.media === "disco" ? "capinha + disco" : "capinha + cartucho"})
              </Label>
              <Input
                id="game-media"
                type="url"
                value={mediaUrl}
                onChange={(e) => setMediaUrl(e.target.value)}
                placeholder="https://…"
              />
            </div>
          </div>

          <fieldset className="grid gap-3 rounded-lg border border-border p-3">
            <div className="flex items-center justify-between gap-2">
              <legend className="px-1 font-display text-xs uppercase tracking-[0.25em] text-muted-foreground">
                Telas do jogo (opcional · até {SCREENSHOT_SLOTS.length})
              </legend>
              {visibleShotSlots < SCREENSHOT_SLOTS.length && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    setVisibleShotSlots((prev) => Math.min(SCREENSHOT_SLOTS.length, prev + 2))
                  }
                >
                  + Adicionar print ({visibleShotSlots}/{SCREENSHOT_SLOTS.length})
                </Button>
              )}
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              {SCREENSHOT_SLOTS.slice(0, visibleShotSlots).map((label, i) => (
                <div key={label} className="grid gap-1.5">
                  <Label htmlFor={`game-shot-${i}`}>{label}</Label>
                  <Input
                    id={`game-shot-${i}`}
                    type="url"
                    value={shots[i] ?? ""}
                    onChange={(e) => {
                      const v = e.target.value;
                      setShots((prev) => prev.map((x, j) => (j === i ? v : x)));
                    }}
                    placeholder="https://…"
                  />
                </div>
              ))}
            </div>
          </fieldset>

          <DialogFooter className="gap-2 sm:justify-between">
            {game && game.availability !== "missing" && onDelete ? (
              <Button
                type="button"
                variant={confirmDelete ? "destructive" : "ghost"}
                disabled={uploadingPct !== null}
                onClick={() => {
                  if (!confirmDelete) return setConfirmDelete(true);
                  onDelete();
                  onOpenChange(false);
                }}
              >
                {confirmDelete ? "Confirmar remoção" : "Remover"}
              </Button>
            ) : (
              <span />
            )}
            <Button type="submit" variant="brand" disabled={uploadingPct !== null}>
              {uploadingPct !== null ? `Enviando ${uploadingPct}%…` : "Salvar"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
