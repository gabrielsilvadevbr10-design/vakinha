"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Progress } from "@/components/ui/progress";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import {
  ArrowLeft, Heart, Shield, ShieldCheck, Copy, Check, Clock,
  MessageCircle, Share2, Link2, Instagram, Facebook, Loader2,
  AlertCircle, ChevronRight, Lock,
} from "lucide-react";
import { toast } from "sonner";

// ---------- Types ----------
type View = "campaign" | "amount" | "pix" | "success";

interface CampaignDTO {
  id: string;
  slug: string;
  title: string;
  beneficiary: string;
  story: string;
  goalCents: number;
  raisedCents: number;
  donorCount: number;
  imageUrl: string | null;
  imageSecondaryUrl: string | null;
  city: string | null;
  status: string;
  progressPct: number;
  daysRemaining: number | null;
}

interface DonationResultDTO {
  donationId: string;
  externalRef: string;
  pixPayload: string;
  amountBRL: number;
}

/** Resposta de POST /api/gerar-pix (gateway Blackcat). */
interface BlackcatPixDTO {
  qrCodeDataUrl: string;
  pixCopiaECola: string;
  transactionId: string;
  status: string;
  invoiceUrl: string | null;
  amountBRL: number;
  donorName: string;
}

interface DonationStatusDTO {
  id: string;
  status: string;
  amountCents: number;
  donorName: string;
  anonymous: boolean;
  message: string | null;
  pixPayload: string;
  externalRef: string;
  createdAt: string;
  paidAt: string | null;
  campaignId: string;
}

// ---------- Helpers ----------
const fmtBRL = (cents: number) =>
  (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

const PRESETS = [10, 25, 50, 100, 250];

// ---------- Main component ----------
export default function Home() {
  const [view, setView] = useState<View>("campaign");
  const [campaign, setCampaign] = useState<CampaignDTO | null>(null);
  const [loadingCampaign, setLoadingCampaign] = useState(true);

  // Donation form state
  const [amount, setAmount] = useState<number>(25);
  const [donorName, setDonorName] = useState("");
  const [message, setMessage] = useState("");
  const [anonymous, setAnonymous] = useState(false);

  // PIX state
  const [donation, setDonation] = useState<DonationResultDTO | null>(null);
  const [donationStatus, setDonationStatus] = useState<DonationStatusDTO | null>(null);
  const [creating, setCreating] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [blackcat, setBlackcat] = useState<BlackcatPixDTO | null>(null);
  const [fallbackQrUrl, setFallbackQrUrl] = useState<string | null>(null);

  // Load campaign on mount
  const loadCampaign = useCallback(async () => {
    setLoadingCampaign(true);
    try {
      const res = await fetch("/api/campaign", { cache: "no-store" });
      if (!res.ok) throw new Error("Falha ao carregar campanha");
      const data = (await res.json()) as CampaignDTO;
      setCampaign(data);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Erro desconhecido";
      toast.error("Erro ao carregar campanha: " + msg);
    } finally {
      setLoadingCampaign(false);
    }
  }, []);

  useEffect(() => {
    loadCampaign();
  }, [loadCampaign]);

  // Poll donation status while on PIX view
  const pollRef = useRef<NodeJS.Timeout | null>(null);
  useEffect(() => {
    if (view !== "pix" || !donation) return;
    let stopped = false;
    const poll = async () => {
      try {
        const res = await fetch(`/api/donations/${donation.donationId}`, { cache: "no-store" });
        if (res.ok) {
          const data = (await res.json()) as DonationStatusDTO;
          setDonationStatus(data);
          if (data.status === "PAID") {
            setView("success");
            stopped = true;
            if (pollRef.current) clearTimeout(pollRef.current);
            // Refresh campaign stats
            loadCampaign();
          } else if (data.status === "EXPIRED") {
            toast.error("Doação expirada. Por favor, gere um novo QR Code.");
            stopped = true;
            if (pollRef.current) clearTimeout(pollRef.current);
          }
        }
      } catch {
        /* ignore transient errors */
      }
      if (!stopped) {
        pollRef.current = setTimeout(poll, 4000);
      }
    };
    poll();
    return () => {
      if (pollRef.current) clearTimeout(pollRef.current);
    };
  }, [view, donation, loadCampaign]);

  // Handlers
  const handleCreateDonation = async () => {
    if (!campaign) return;
    if (amount < 1) {
      toast.error("Valor mínimo: R$ 1,00");
      return;
    }
    if (amount > 50_000) {
      toast.error("Valor máximo por doação: R$ 50.000,00");
      return;
    }
    if (!donorName.trim()) {
      toast.error("Informe seu nome");
      return;
    }
    setCreating(true);
    try {
      const res = await fetch("/api/donations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          campaignId: campaign.id,
          amountBRL: amount,
          donorName,
          message: message || undefined,
          anonymous,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data?.error ?? "Erro ao criar doação");
        return;
      }
      setDonation(data as DonationResultDTO);
      
      try {
        const QRCode = (await import("qrcode")).default;
        const url = await QRCode.toDataURL(data.pixPayload, {
          margin: 1,
          width: 320,
          color: { dark: "#2b1f2a", light: "#ffffff" },
          errorCorrectionLevel: "M",
        });
        setFallbackQrUrl(url);
      } catch (qrErr) {
        console.error("[gerar-pix] Falha ao gerar QR local:", qrErr);
        setFallbackQrUrl(null);
      }
      
      setDonationStatus(null);
      setBlackcat(null);
      setView("pix");
      toast.success("PIX gerado! Escaneie o QR Code ou copie o código.");

      // Cobrança dinâmica via gateway Blackcat. Se o gateway estiver
      // indisponível, a tela segue funcionando com o PIX estático acima.
      void requestBlackcatPix();
    } finally {
      setCreating(false);
    }
  };

  /** Gera a cobrança PIX no Blackcat e devolve QR Code + "Copia e Cola". */
  const requestBlackcatPix = async () => {
    const publicKey = process.env.NEXT_PUBLIC_BLACKCAT_PUBLIC_KEY;
    try {
      const res = await fetch("/api/gerar-pix", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(publicKey ? { "X-Blackcat-Public-Key": publicKey } : {}),
        },
        body: JSON.stringify({
          amountBRL: amount,
          donorName: donorName.trim(),
          metadata: campaign ? `Campanha Amora — ${campaign.title}` : undefined,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        console.warn("Blackcat indisponível, usando PIX estático:", err?.error);
        return;
      }
      setBlackcat((await res.json()) as BlackcatPixDTO);
    } catch (err) {
      console.warn("Falha ao chamar /api/gerar-pix, usando PIX estático:", err);
    }
  };

  const handleSimulateConfirm = async () => {
    if (!donation) return;
    setConfirming(true);
    try {
      const res = await fetch(`/api/donations/${donation.donationId}/confirm`, {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data?.error ?? "Erro ao confirmar");
        return;
      }
      toast.success("Pagamento confirmado! Obrigado pela sua doação 💗");
      setView("success");
      loadCampaign();
    } finally {
      setConfirming(false);
    }
  };

  const handleCopyPix = async () => {
    const code = blackcat?.pixCopiaECola ?? donation?.pixPayload;
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      toast.success("Código PIX copiado!");
    } catch {
      toast.error("Não foi possível copiar. Copie manualmente.");
    }
  };

  const handleReset = () => {
    setDonation(null);
    setDonationStatus(null);
    setBlackcat(null);
    setFallbackQrUrl(null);
    setAmount(25);
    setMessage("");
    setView("campaign");
  };

  if (loadingCampaign) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-secondary/40">
        <div className="flex flex-col items-center gap-3 text-foreground/60">
          <Loader2 className="size-8 animate-spin text-primary" />
          <p className="text-sm">Carregando campanha...</p>
        </div>
      </div>
    );
  }

  if (!campaign) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-secondary/40 px-6">
        <div className="text-center max-w-sm">
          <AlertCircle className="mx-auto size-10 text-destructive mb-3" />
          <h1 className="text-xl font-bold mb-2">Não foi possível carregar a campanha</h1>
          <p className="text-sm text-muted-foreground mb-4">Tente novamente em instantes.</p>
          <Button onClick={loadCampaign}>Tentar novamente</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-secondary/40 flex flex-col">
      {/* ===== Header ===== */}
      <header className="sticky top-0 z-20 bg-white/85 backdrop-blur-md border-b border-pink-100">
        <div className="mx-auto max-w-2xl px-4 h-14 flex items-center justify-between">
          <div className="flex items-center gap-2">
            {view !== "campaign" && (
              <Button
                variant="ghost"
                size="icon"
                className="rounded-full hover:bg-pink-50"
                onClick={handleReset}
                aria-label="Voltar"
              >
                <ArrowLeft className="size-5" />
              </Button>
            )}
            <div className="flex items-center gap-2">
              <div className="size-7 rounded-full bg-gradient-to-br from-pink-400 to-pink-600 flex items-center justify-center">
                <Heart className="size-4 text-white fill-white" />
              </div>
              <span className="font-bold text-sm tracking-tight">Campanha Amora</span>
            </div>
          </div>
          <Badge variant="secondary" className="gap-1 bg-pink-50 text-pink-700 border-pink-100">
            <Shield className="size-3" /> Seguro
          </Badge>
        </div>
      </header>

      {/* ===== Main ===== */}
      <main className="flex-1 mx-auto w-full max-w-2xl px-4 pb-8 pt-4">
        <AnimatePresence mode="wait">
          {view === "campaign" && (
            <motion.div
              key="campaign"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.25 }}
            >
              <CampaignView campaign={campaign} onDonate={() => setView("amount")} />
            </motion.div>
          )}
          {view === "amount" && (
            <motion.div
              key="amount"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.25 }}
            >
              <AmountView
                campaign={campaign}
                amount={amount}
                setAmount={setAmount}
                donorName={donorName}
                setDonorName={setDonorName}
                message={message}
                setMessage={setMessage}
                anonymous={anonymous}
                setAnonymous={setAnonymous}
                onSubmit={handleCreateDonation}
                loading={creating}
              />
            </motion.div>
          )}
          {view === "pix" && donation && (
            <motion.div
              key="pix"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.25 }}
            >
               <PixView
                 donation={donation}
                 status={donationStatus?.status ?? "PENDING"}
                 blackcat={blackcat}
                 fallbackQr={fallbackQrUrl}
                 onCopy={handleCopyPix}
                 onSimulate={handleSimulateConfirm}
                 confirming={confirming}
               />
            </motion.div>
          )}
          {view === "success" && donation && (
            <motion.div
              key="success"
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.35 }}
            >
              <SuccessView
                amount={donation.amountBRL}
                donorName={anonymous ? "Anônimo" : donorName}
                campaign={campaign}
                onBack={handleReset}
              />
            </motion.div>
          )}
        </AnimatePresence>
      </main>

      {/* ===== Footer (sticky) ===== */}
      <footer className="mt-auto bg-white border-t border-pink-100">
        <div className="mx-auto max-w-2xl px-4 py-6">
          <div className="flex flex-col gap-3 items-center text-center">
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <ShieldCheck className="size-3.5 text-pink-600" />
              Pagamentos processados via PIX com criptografia ponta-a-ponta
            </div>
            <div className="text-[11px] text-muted-foreground/70">
              © 2026 ONG Parceira Amora · CNPJ 00.000.000/0001-00 · São Paulo, SP
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}

// ============ Campaign view ============
function CampaignView({
  campaign,
  onDonate,
}: {
  campaign: CampaignDTO;
  onDonate: () => void;
}) {
  const [copiedLink, setCopiedLink] = useState(false);
  const shareLink = typeof window !== "undefined" ? window.location.href : "";

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(shareLink);
      setCopiedLink(true);
      toast.success("Link copiado!");
      setTimeout(() => setCopiedLink(false), 1500);
    } catch {
      toast.error("Não foi possível copiar o link");
    }
  };

  const shareWhatsApp = () => {
    const text = encodeURIComponent(
      `Ajude a Amora a vencer o câncer! 🐱💗 ${shareLink}`,
    );
    window.open(`https://wa.me/?text=${text}`, "_blank", "noopener,noreferrer");
  };

  return (
    <div className="space-y-5">
      {/* Hero photos */}
      <div className="grid grid-cols-3 gap-3">
        <div className="col-span-2 relative aspect-[4/3] rounded-2xl overflow-hidden bg-pink-100 shadow-md">
          {campaign.imageUrl && (
            <img
              src={campaign.imageUrl}
              alt="Foto da Amora"
              className="size-full object-cover"
            />
          )}
          <div className="absolute top-3 left-3">
            <Badge className="bg-white/95 text-pink-700 border-0 gap-1.5 shadow-sm">
              <span className="size-1.5 rounded-full bg-pink-500 animate-pulse" />
              AO VIVO
            </Badge>
          </div>
        </div>
        <div className="relative aspect-square rounded-2xl overflow-hidden bg-pink-200 shadow-md">
          {campaign.imageSecondaryUrl && (
            <img
              src={campaign.imageSecondaryUrl}
              alt="Foto secundária da Amora"
              className="size-full object-cover"
            />
          )}
          <div className="absolute inset-0 bg-black/45 flex flex-col items-center justify-center text-white">
          </div>
        </div>
      </div>

      {/* Title block */}
      <div>
        <h1 className="text-2xl font-extrabold tracking-tight leading-tight">
          Ajude a <span className="text-pink-600">Amora</span> a Vencer o Câncer
        </h1>
        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <Badge variant="secondary" className="bg-pink-50 text-pink-700 border-pink-100">
            🐈 Gata · 4 anos
          </Badge>
          <span>·</span>
          <span>{campaign.city ?? "São Paulo, SP"}</span>
        </div>
      </div>

      {/* Body */}
      <p className="text-sm text-muted-foreground leading-relaxed">
        <strong className="text-foreground">Amora tem câncer e precisa de tratamento.</strong>{" "}
        Cada ajuda conta para a cirurgia, quimioterapia e exames que vão devolver o conforto e o
        brilho no olhar dela.
      </p>

      {/* Progress card */}
      <div className="rounded-2xl border border-pink-100 bg-gradient-to-b from-white to-pink-50/50 p-4 shadow-sm">
        <div className="flex items-baseline justify-between mb-2">
          <div>
            <span className="text-2xl font-extrabold text-pink-600">
              {fmtBRL(campaign.raisedCents)}
            </span>
            <span className="text-sm text-muted-foreground ml-1">/ arrecadado</span>
          </div>
          <div className="text-xs text-muted-foreground">
            Meta: <strong className="text-foreground">{fmtBRL(campaign.goalCents)}</strong>
          </div>
        </div>
        <Progress
          value={campaign.progressPct}
          className="h-3 bg-pink-100 [&>div]:bg-gradient-to-r [&>div]:from-pink-400 [&>div]:to-pink-600"
        />
        <div className="mt-2 flex justify-between text-[11px] text-muted-foreground font-medium">
          <span className="flex items-center gap-1">
            <Heart className="size-3" /> <strong className="text-foreground">{campaign.donorCount}</strong> doadores
          </span>
          <span className="flex items-center gap-1">
            <Clock className="size-3" /> <strong className="text-foreground">
              {campaign.daysRemaining ?? 23}
            </strong> dias restantes
          </span>
          <span><strong className="text-foreground">{campaign.progressPct}%</strong> concluído</span>
        </div>
      </div>

      {/* CTA */}
      <div className="space-y-2.5">
        <Button
          size="lg"
          className="w-full h-14 text-base font-bold rounded-2xl bg-gradient-to-b from-pink-500 to-pink-600 hover:from-pink-600 hover:to-pink-700 shadow-lg shadow-pink-500/30 gap-2"
          onClick={onDonate}
        >
          <span className="bg-white text-pink-600 text-xs font-extrabold px-2 py-0.5 rounded-md">PIX</span>
          Doar via PIX
        </Button>
        <div className="flex items-center justify-center">
          <span className="text-xs bg-pink-50 border border-dashed border-pink-200 px-3 py-1.5 rounded-lg text-muted-foreground">
            Valor mínimo: <strong className="text-pink-700">R$ 1,00</strong>
          </span>
        </div>
      </div>

      {/* Trust row */}
      <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
        <Lock className="size-3 text-pink-600 shrink-0" />
        <span>Campanha verificada · Saque transparente para a ONG Parceira</span>
      </div>

      {/* Share footer */}
      <div className="pt-3 border-t border-pink-100 flex items-center justify-between">
        <span className="text-xs font-medium text-muted-foreground">Compartilhe para ajudar:</span>
        <div className="flex gap-2">
          <ShareBtn label="WhatsApp" onClick={shareWhatsApp}>
            <MessageCircle className="size-4 text-green-600" />
          </ShareBtn>
          <ShareBtn label="Instagram" onClick={() => toast.info("Abra o Instagram e cole o link")}>
            <Instagram className="size-4 text-pink-600" />
          </ShareBtn>
          <ShareBtn label="Facebook" onClick={() => toast.info("Abra o Facebook e cole o link")}>
            <Facebook className="size-4 text-blue-600" />
          </ShareBtn>
          <ShareBtn label="Copiar link" onClick={copyLink}>
            {copiedLink ? <Check className="size-4 text-green-600" /> : <Link2 className="size-4 text-pink-600" />}
          </ShareBtn>
        </div>
      </div>
    </div>
  );
}

function ShareBtn({ children, label, onClick }: { children: React.ReactNode; label: string; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      aria-label={label}
      title={label}
      className="size-9 rounded-full bg-pink-50 border border-pink-100 flex items-center justify-center hover:bg-pink-100 transition-colors"
    >
      {children}
    </button>
  );
}

// ============ Amount view ============
function AmountView({
  campaign,
  amount,
  setAmount,
  donorName,
  setDonorName,
  message,
  setMessage,
  anonymous,
  setAnonymous,
  onSubmit,
  loading,
}: {
  campaign: CampaignDTO;
  amount: number;
  setAmount: (n: number) => void;
  donorName: string;
  setDonorName: (s: string) => void;
  message: string;
  setMessage: (s: string) => void;
  anonymous: boolean;
  setAnonymous: (b: boolean) => void;
  onSubmit: () => void;
  loading: boolean;
}) {
  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-bold mb-1">Escolha o valor da doação</h2>
        <p className="text-sm text-muted-foreground">Cada real faz a diferença para a Amora.</p>
      </div>

      {/* Preset grid */}
      <div className="grid grid-cols-3 gap-2.5">
        {PRESETS.map((v) => (
          <button
            key={v}
            onClick={() => setAmount(v)}
            className={`h-14 rounded-2xl border-2 font-bold text-sm transition-all ${
              amount === v
                ? "border-pink-500 bg-pink-50 text-pink-700 shadow-sm"
                : "border-pink-100 bg-white text-foreground hover:border-pink-300"
            }`}
          >
            R$ {v}
          </button>
        ))}
      </div>

      {/* Custom amount */}
      <div className="space-y-1.5">
        <Label htmlFor="amount">Ou digite outro valor</Label>
        <div className="relative">
          <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground font-medium">R$</span>
          <Input
            id="amount"
            type="number"
            min={1}
            max={50000}
            step={1}
            value={amount || ""}
            onChange={(e) => setAmount(parseFloat(e.target.value) || 0)}
            className="pl-9 h-12 rounded-xl text-base font-semibold border-pink-100 focus-visible:ring-pink-500"
          />
        </div>
        <p className="text-[11px] text-muted-foreground">Valor mínimo: R$ 1,00 · máximo: R$ 50.000,00</p>
      </div>

      {/* Donor info */}
      <div className="space-y-3 pt-2">
        <div className="space-y-1.5">
          <Label htmlFor="name">Seu nome <span className="text-pink-600">*</span></Label>
          <Input
            id="name"
            value={donorName}
            onChange={(e) => setDonorName(e.target.value)}
            maxLength={80}
            className="h-11 rounded-xl border-pink-100 focus-visible:ring-pink-500"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="msg">Mensagem de carinho (opcional)</Label>
          <Textarea
            id="msg"
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            maxLength={200}
            placeholder="Ex: Força, Amora! 💗"
            className="rounded-xl border-pink-100 focus-visible:ring-pink-500 min-h-[80px]"
          />
        </div>
        <label className="flex items-center gap-2 text-sm cursor-pointer select-none">
          <Checkbox
            checked={anonymous}
            onCheckedChange={(v) => setAnonymous(v === true)}
            className="border-pink-300 data-[state=checked]:bg-pink-500 data-[state=checked]:border-pink-500"
          />
          <span>Doar anônimo (oculta seu nome publicamente)</span>
        </label>
      </div>

      {/* Summary + CTA */}
      <div className="pt-2 space-y-3">
        <div className="rounded-2xl bg-pink-50 border border-pink-100 p-4 flex items-center justify-between">
          <span className="text-sm text-muted-foreground">Você vai doar</span>
          <span className="text-xl font-extrabold text-pink-600">{fmtBRL(Math.round(amount * 100))}</span>
        </div>
        <Button
          size="lg"
          className="w-full h-14 text-base font-bold rounded-2xl bg-gradient-to-b from-pink-500 to-pink-600 hover:from-pink-600 hover:to-pink-700 shadow-lg shadow-pink-500/30 gap-2"
          onClick={onSubmit}
          disabled={loading || !donorName.trim() || amount < 1}
        >
          {loading ? (
            <>
              <Loader2 className="size-5 animate-spin" /> Gerando PIX...
            </>
          ) : (
            <>
              Gerar PIX · {fmtBRL(Math.round(amount * 100))}
            </>
          )}
        </Button>
        <p className="text-center text-[11px] text-muted-foreground flex items-center justify-center gap-1">
          <Lock className="size-3" /> Pagamento seguro · Você será redirecionado ao app do banco
        </p>
      </div>
    </div>
  );
}

// ============ PIX view ============
function PixView({
  donation,
  status,
  blackcat,
  fallbackQr,
  onCopy,
  onSimulate,
  confirming,
}: {
  donation: DonationResultDTO;
  status: string;
  blackcat: BlackcatPixDTO | null;
  fallbackQr: string | null;
  onCopy: () => void;
  onSimulate: () => void;
  confirming: boolean;
}) {
  const [copied, setCopied] = useState(false);

  // Quando o Blackcat devolve a cobrança, usamos a imagem do gateway.
  // Sem ele, usamos o QR Code gerado localmente no momento da criação da doação.
  const pixCopiaECola = blackcat?.pixCopiaECola ?? donation.pixPayload;
  const qrDataUrl = blackcat?.qrCodeDataUrl ?? fallbackQr;

  const handleCopy = () => {
    onCopy();
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-bold mb-1">Pague com PIX</h2>
        <p className="text-sm text-muted-foreground">
          Escaneie o QR Code ou copie o código abaixo. Sua doação é confirmada em segundos.
        </p>
      </div>

      {/* QR Card */}
      <div className="rounded-3xl border-2 border-pink-100 bg-white p-5 shadow-md text-center">
        <div className="flex items-center justify-center gap-2 mb-3">
          <Badge className="bg-pink-50 text-pink-700 border-pink-100 gap-1.5">
            <span className="size-1.5 rounded-full bg-pink-500 animate-pulse" />
            {status === "PENDING" ? "AGUARDANDO PAGAMENTO" : status}
          </Badge>
        </div>
        <div className="mx-auto size-64 rounded-2xl bg-white p-2 border border-pink-100">
          {qrDataUrl ? (
            <img src={qrDataUrl} alt="QR Code PIX" className="size-full object-contain" />
          ) : (
            <div className="size-full flex items-center justify-center">
              <Loader2 className="size-8 animate-spin text-pink-500" />
            </div>
          )}
        </div>
        <p className="mt-3 text-sm font-semibold">{fmtBRL(Math.round(donation.amountBRL * 100))}</p>
        <p className="text-[11px] text-muted-foreground">para ONG Parceira Amora</p>
      </div>

      {/* Copy PIX code */}
      <div className="space-y-2">
        <Label className="text-xs text-muted-foreground">Copia e Cola</Label>
        <div className="flex gap-2">
          <Input
            readOnly
            value={pixCopiaECola}
            className="font-mono text-[11px] h-11 rounded-xl border-pink-100 bg-pink-50/30"
          />
          <Button
            onClick={handleCopy}
            aria-label="Copiar código Pix"
            className="h-11 px-4 rounded-xl bg-pink-600 hover:bg-pink-700 shrink-0 gap-1.5"
          >
            {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
            {copied ? "Copiado!" : "Copiar"}
          </Button>
        </div>
        {blackcat?.transactionId && (
          <p className="text-[11px] text-muted-foreground break-all">
            Transação Blackcat: <code className="font-mono">{blackcat.transactionId}</code>
          </p>
        )}
        {!blackcat && (
          <p className="text-[11px] text-muted-foreground break-all">
            Ref: <code className="font-mono">{donation.externalRef}</code>
          </p>
        )}
      </div>

      {/* Simulate confirm (demo only) */}
      <div className="rounded-2xl border border-dashed border-pink-200 bg-pink-50/50 p-4 space-y-2.5">
        <div className="flex items-start gap-2 text-[11px] text-muted-foreground">
          <AlertCircle className="size-3.5 text-pink-600 shrink-0 mt-0.5" />
          <p>
            <strong className="text-pink-700">Modo demonstração:</strong> Em produção, este passo é
            substituído pelo webhook do gateway PIX (Mercado Pago, PagSeguro, etc.) com verificação
            de assinatura. Aqui você pode simular o pagamento para testar o fluxo.
          </p>
        </div>
        <Button
          variant="outline"
          onClick={onSimulate}
          disabled={confirming}
          className="w-full h-11 rounded-xl border-pink-300 text-pink-700 hover:bg-pink-100 gap-2"
        >
          {confirming ? (
            <>
              <Loader2 className="size-4 animate-spin" /> Confirmando...
            </>
          ) : (
            <>
              <ShieldCheck className="size-4" /> Simular pagamento recebido
            </>
          )}
        </Button>
      </div>
    </div>
  );
}

// ============ Success view ============
function SuccessView({
  amount,
  donorName,
  campaign,
  onBack,
}: {
  amount: number;
  donorName: string;
  campaign: CampaignDTO;
  onBack: () => void;
}) {
  const shareLink = typeof window !== "undefined" ? window.location.href : "";
  return (
    <div className="text-center py-8 space-y-5">
      <motion.div
        initial={{ scale: 0 }}
        animate={{ scale: 1 }}
        transition={{ delay: 0.15, type: "spring", stiffness: 200 }}
        className="size-20 mx-auto rounded-full bg-gradient-to-br from-pink-400 to-pink-600 flex items-center justify-center shadow-lg shadow-pink-500/40"
      >
        <Heart className="size-9 text-white fill-white" />
      </motion.div>
      <div className="space-y-1">
        <h1 className="text-2xl font-extrabold">Obrigado{donorName ? `, ${donorName}` : ""}! 💗</h1>
        <p className="text-sm text-muted-foreground">
          Sua doação de <strong className="text-pink-600">{fmtBRL(Math.round(amount * 100))}</strong> foi recebida e já está ajudando a Amora.
        </p>
      </div>

      {/* Updated progress */}
      <div className="rounded-2xl border border-pink-100 bg-gradient-to-b from-white to-pink-50/50 p-4 text-left">
        <div className="flex items-baseline justify-between mb-2">
          <div>
            <span className="text-xl font-extrabold text-pink-600">{fmtBRL(campaign.raisedCents)}</span>
            <span className="text-xs text-muted-foreground ml-1">arrecadado</span>
          </div>
          <div className="text-xs text-muted-foreground">
            Meta: <strong className="text-foreground">{fmtBRL(campaign.goalCents)}</strong>
          </div>
        </div>
        <Progress
          value={campaign.progressPct}
          className="h-3 bg-pink-100 [&>div]:bg-gradient-to-r [&>div]:from-pink-400 [&>div]:to-pink-600"
        />
        <p className="mt-2 text-xs text-center text-muted-foreground">
          <strong className="text-foreground">{campaign.progressPct}%</strong> da meta atingida · {campaign.donorCount} doadores
        </p>
      </div>

      {/* Share */}
      <div className="pt-2 space-y-3">
        <p className="text-sm font-medium">Compartilhe para mobilizar mais ajuda:</p>
        <div className="flex justify-center gap-2">
          <Button
            variant="outline"
            size="sm"
            className="rounded-full border-green-200 text-green-700 hover:bg-green-50 gap-1.5"
            onClick={() => {
              const text = encodeURIComponent(`Acabei de doar para a Amora! 🐱💗 ${shareLink}`);
              window.open(`https://wa.me/?text=${text}`, "_blank", "noopener,noreferrer");
            }}
          >
            <MessageCircle className="size-4" /> WhatsApp
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="rounded-full border-pink-200 text-pink-700 hover:bg-pink-50 gap-1.5"
            onClick={async () => {
              try { await navigator.clipboard.writeText(shareLink); toast.success("Link copiado!"); }
              catch { toast.error("Não foi possível copiar"); }
            }}
          >
            <Link2 className="size-4" /> Copiar link
          </Button>
        </div>
      </div>

      <Button
        variant="ghost"
        onClick={onBack}
        className="text-muted-foreground gap-1"
      >
        <ChevronRight className="size-4 rotate-180" /> Voltar à campanha
      </Button>
    </div>
  );
}
