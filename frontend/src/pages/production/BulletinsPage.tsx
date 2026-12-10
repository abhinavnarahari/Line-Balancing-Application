import { useState, useEffect, useMemo } from "react";
import { useCanPlan } from "../../features/auth/AuthContext";
import { Link } from "react-router-dom";
import { 
  Plus, 
  Search, 
  FileText, 
  FileSpreadsheet, 
  Clock, 
  Layers, 
  Tag, 
  CheckCircle2, 
  Edit2, 
  Copy, 
  Trash2, 
  Eye, 
  Sliders,
  X,
  AlertCircle,
  RefreshCw,
  GitBranch
} from "lucide-react";
import { motion } from "framer-motion";
import * as XLSX from "xlsx";
import { saveWorkbook } from "../../utils/excel";
import { BULLETINS_TEMPLATE } from "../../utils/importTemplates";

import { Button } from "../../components/ui/Button";
import { PageHeader, DataCard, EmptyState, SkeletonTable } from "../../components/ui/PremiumUI";
import { CustomSelect } from "../../components/ui/CustomSelect";
import { Modal } from "../../components/ui/Modal";

import { 
  exportBulletinsDetailed, 
  importBulletinsFromExcel, 
  downloadBulletinTemplate, 
  type ImportResult 
} from "../../features/bulletins/bulletinExcel";

import { bulletinsApi, isBulletinEditable, bulletinStatusChoices, type OperationBulletin, type CreateBulletinDTO, type BulletinStatus } from "../../features/bulletins/api";
import { getErrorMessage } from "../../lib/api";
import { BulletinForm } from "../../features/bulletins/BulletinForm";
import { BulletinDetailModal } from "../../features/bulletins/BulletinDetailModal";

import { stylesApi, type Style } from "../../features/styles/api";
import { operationsApi, type Operation } from "../../features/operations/api";
import { notifyMasterDataUpdated, useMasterDataSubscription } from "../../utils/masterDataEvents";
import { toLocalDateString } from "../../utils/date";

export function BulletinsPage() {
  const canPlan = useCanPlan();
  const [bulletins, setBulletins] = useState<OperationBulletin[]>([]);
  const [styles, setStyles] = useState<Style[]>([]);
  const [operations, setOperations] = useState<Operation[]>([]);
  
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"ALL" | BulletinStatus>("ALL");
  const [styleFilter, setStyleFilter] = useState<string>("ALL");
  const [sortBy, setSortBy] = useState<"CREATED_DESC" | "CODE_ASC" | "SMV_DESC" | "SMV_ASC">("CREATED_DESC");

  // Modal states
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingBulletin, setEditingBulletin] = useState<OperationBulletin | null>(null);
  const [viewingBulletin, setViewingBulletin] = useState<OperationBulletin | null>(null);
  const [cloningBulletin, setCloningBulletin] = useState<OperationBulletin | null>(null);
  const [cloneCode, setCloneCode] = useState("");
  const [cloneName, setCloneName] = useState("");
  const [deletingBulletin, setDeletingBulletin] = useState<OperationBulletin | null>(null);

  const [isImporting, setIsImporting] = useState(false);
  const [importSummaryModal, setImportSummaryModal] = useState<ImportResult | null>(null);

  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3500);
  };

  const loadData = async () => {
    setLoading(true);
    try {
      const [bulData, styleData, opData] = await Promise.all([
        bulletinsApi.getBulletins(),
        stylesApi.getStyles(),
        operationsApi.getOperations(),
      ]);
      setBulletins(bulData || []);
      setStyles(styleData || []);
      setOperations(opData || []);
    } catch (e) {
      console.error("Failed to load bulletin data:", e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { loadData(); }, []);

  useMasterDataSubscription(["operation", "style", "bulletin", "all"], loadData);

  // Executive KPI Aggregations
  const kpis = useMemo(() => {
    const total = bulletins.length;
    const published = bulletins.filter(b => b.status === "PUBLISHED").length;
    const drafts = bulletins.filter(b => b.status === "DRAFT").length;
    const archived = bulletins.filter(b => b.status === "ARCHIVED").length;
    
    const totalSmvSum = bulletins.reduce((acc, b) => acc + (Number(b.totalSmv) || 0), 0);
    const avgSmv = total > 0 ? (totalSmvSum / total).toFixed(2) : "0.00";
    const avgSmvSec = total > 0 ? ((totalSmvSum * 60) / total).toFixed(1) : "0.0";

    const linkedStyleSet = new Set<string>();
    bulletins.forEach(b => {
      (b.styles || []).forEach(s => linkedStyleSet.add(String(s.id)));
    });

    return {
      total,
      published,
      drafts,
      archived,
      avgSmv,
      avgSmvSec,
      linkedStylesCount: linkedStyleSet.size,
    };
  }, [bulletins]);

  // Filter & Sort Pipeline
  const filteredBulletins = useMemo(() => {
    return bulletins
      .filter(b => {
        // Status filter
        if (statusFilter !== "ALL" && b.status !== statusFilter) return false;

        // Style filter
        if (styleFilter !== "ALL") {
          const hasStyle = (b.styles || []).some(s => String(s.id) === styleFilter);
          if (!hasStyle) return false;
        }

        // Search query
        if (search.trim()) {
          const q = search.toLowerCase();
          const matchCode = b.bulletinCode?.toLowerCase().includes(q);
          const matchName = b.name?.toLowerCase().includes(q);
          const matchDesc = b.description?.toLowerCase().includes(q);
          const matchStyles = (b.styles || []).some(s => s.styleNo?.toLowerCase().includes(q) || s.buyer?.toLowerCase().includes(q));
          const matchOps = (b.lines || []).some(l => l.operationName?.toLowerCase().includes(q) || l.operationCode?.toLowerCase().includes(q));

          if (!matchCode && !matchName && !matchDesc && !matchStyles && !matchOps) return false;
        }

        return true;
      })
      .sort((a, b) => {
        if (sortBy === "CODE_ASC") return a.bulletinCode.localeCompare(b.bulletinCode);
        if (sortBy === "SMV_DESC") return (Number(b.totalSmv) || 0) - (Number(a.totalSmv) || 0);
        if (sortBy === "SMV_ASC") return (Number(a.totalSmv) || 0) - (Number(b.totalSmv) || 0);
        // Default: CREATED_DESC
        const dA = new Date(a.createdAt || 0).getTime();
        const dB = new Date(b.createdAt || 0).getTime();
        return dB - dA;
      });
  }, [bulletins, statusFilter, styleFilter, search, sortBy]);

  // Create or Update Bulletin Submit
  const handleFormSubmit = async (data: CreateBulletinDTO) => {
    try {
      if (editingBulletin && editingBulletin.id) {
        await bulletinsApi.updateBulletin(editingBulletin.id, { ...data, rowVersion: editingBulletin.rowVersion });
        showToast(`✓ Operation Bulletin '${data.bulletinCode}' updated successfully`);
      } else {
        await bulletinsApi.createBulletin(data);
        showToast(`✓ Operation Bulletin '${data.bulletinCode}' created successfully`);
      }
      setIsFormOpen(false);
      setEditingBulletin(null);
      notifyMasterDataUpdated("bulletin");
      await loadData();
    } catch (err: any) {
      console.error("Failed to save bulletin:", err);
      showToast(`❌ ${err?.response?.data?.message || err?.message || "Failed to save operation bulletin"}`);
    }
  };

  // Edit in place, or — for approved/released bulletins, which are locked — create a DRAFT revision and edit that
  const handleEditOrRevise = async (bulletin: OperationBulletin) => {
    if (isBulletinEditable(bulletin.status)) {
      setEditingBulletin(bulletin);
      setIsFormOpen(true);
      return;
    }
    if (!bulletin.id) return;
    try {
      const revision = await bulletinsApi.createRevision(bulletin.id);
      showToast(`✓ Revision ${String(revision.revisionNumber ?? "").padStart(2, "0")} of '${bulletin.bulletinCode}' created as DRAFT`);
      notifyMasterDataUpdated("bulletin");
      await loadData();
      setEditingBulletin(revision);
      setIsFormOpen(true);
    } catch (err) {
      showToast(`❌ ${getErrorMessage(err, "Failed to create revision")}`);
    }
  };

  // Quick Status Change
  const handleStatusChange = async (id: string | number, newStatus: any) => {
    try {
      await bulletinsApi.updateStatus(id, newStatus);
      showToast(`✓ Status updated to ${newStatus}`);
      notifyMasterDataUpdated("bulletin");
      await loadData();
    } catch (err: any) {
      console.error("Failed to update status:", err);
      showToast(`❌ ${err?.response?.data?.message || err?.message || "Failed to update status"}`);
    }
  };

  // Clone Bulletin Action
  const handleExecuteClone = async () => {
    if (!cloningBulletin || !cloningBulletin.id) return;
    try {
      const cloned = await bulletinsApi.cloneBulletin(cloningBulletin.id, cloneCode, cloneName);
      showToast(`✓ Cloned as '${cloned.bulletinCode}' (v${cloned.version})`);
      setCloningBulletin(null);
      setCloneCode("");
      setCloneName("");
      notifyMasterDataUpdated("bulletin");
      loadData();
    } catch (err) {
      console.error("Clone failed:", err);
      showToast(`❌ ${getErrorMessage(err, "Failed to clone bulletin")}`);
    }
  };

  // Delete Bulletin Action
  const handleExecuteDelete = async () => {
    if (!deletingBulletin || !deletingBulletin.id) return;
    try {
      await bulletinsApi.deleteBulletin(deletingBulletin.id);
      showToast(`✓ Deleted bulletin '${deletingBulletin.bulletinCode}'`);
      setDeletingBulletin(null);
      if (viewingBulletin?.id === deletingBulletin.id) setViewingBulletin(null);
      notifyMasterDataUpdated("bulletin");
      loadData();
    } catch (err) {
      console.error("Delete failed:", err);
      showToast(`❌ ${getErrorMessage(err, "Failed to delete bulletin")}`);
    }
  };

  // 1. Export All Detailed (All 25 fields across bulletin header & lines, SMV in seconds)
  const handleExportAllDetailed = async () => {
    const listToExport = filteredBulletins.length > 0 ? filteredBulletins : bulletins;
    if (await exportBulletinsDetailed(listToExport, `Operation_Bulletins_Full_${toLocalDateString()}`)) {
      showToast(`✓ Exported ${listToExport.length} bulletin(s)`);
    }
  };

  // 2. Download Pre-configured Sample Template
  const handleDownloadTemplate = () => {
    downloadBulletinTemplate("Operation_Bulletin_Import_Template");
    showToast("✓ Downloaded Operation Bulletin Excel import template");
  };

  // 3. Import Bulletins from Excel with All Fields
  const handleImportExcel = async (file: File) => {
    setIsImporting(true);
    try {
      const result = await importBulletinsFromExcel(file, bulletins, operations, styles);
      await loadData();
      setImportSummaryModal(result);
      if (result.success) {
        showToast(`✓ Successfully imported ${result.bulletinsCreated + result.bulletinsUpdated} bulletins (${result.totalLinesProcessed} operations)`);
      } else {
        showToast("⚠️ Bulletin import completed with issues. Review diagnostics.");
      }
    } catch (err: any) {
      console.error("Import failed:", err);
      showToast(`❌ Import error: ${err?.message || "Failed to process Excel file"}`);
    } finally {
      setIsImporting(false);
    }
  };

  // 4. Export Summary List
  const handleExportAllExcel = () => {
    const rows = filteredBulletins.map(b => ({
      "Bulletin Code": b.bulletinCode,
      "Name": b.name,
      "Version": `v${b.version}`,
      "Status": b.status,
      "Total SMV (sec)": Number(((b.totalSmv || 0) * 60).toFixed(1)),
      "Total Operations": b.lines?.length || 0,
      "Linked Styles": (b.styles || []).map(s => s.styleNo).join(", ") || "None",
      "Created At": b.createdAt ? new Date(b.createdAt).toLocaleDateString() : "—",
      "Description": b.description || "",
    }));

    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Bulletins Library");
    void saveWorkbook(wb, `Operation_Bulletins_Summary_${toLocalDateString()}.xlsx`);
  };

  return (
    <div className="space-y-6 w-full p-4 sm:p-6 lg:p-8 font-sans bg-[#F6F1E8] min-h-screen">
      {/* Toast Notification */}
      {toastMessage && (
        <div className="fixed top-20 right-8 z-[10001] bg-[#221912] text-white px-5 py-3 rounded-2xl shadow-2xl border border-slate-700 flex items-center gap-3 animate-in slide-in-from-top-4 duration-200">
          <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
          <span className="text-xs font-bold">{toastMessage}</span>
        </div>
      )}

      {/* ── 1. Page Header ───────────────────────────────────────────── */}
      <PageHeader
        eyebrow="Industrial Engineering"
        title="Operation Bulletins"
        showImportExport={true}
        onExport={handleExportAllDetailed}
        onImport={canPlan ? handleImportExcel : undefined}
        importTemplate={BULLETINS_TEMPLATE}
        onDownloadTemplate={handleDownloadTemplate}
        action={
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleExportAllExcel}
              className="h-9 px-3 rounded-xl border border-[#E6DDCE] bg-white hover:bg-[#FAF8F5] text-[#8C7E6E] hover:text-[#221912] text-xs font-bold shadow-2xs transition-all flex items-center gap-1.5 cursor-pointer"
              title="Export high-level summary overview"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-[#9C5B3C]" />
              <span>Summary</span>
            </button>

            {canPlan && <Button 
              onClick={() => {
                setEditingBulletin(null);
                setIsFormOpen(true);
              }} 
              size="md" 
              className="bg-[#9C5B3C] hover:bg-[#B06C49] text-white shadow-sm shadow-[#9C5B3C]/20"
            >
              <Plus className="h-4 w-4 mr-1.5" />
              Create Operation Bulletin
            </Button>}
          </div>
        }
      />

      {/* ── 2. Executive KPI Cards ───────────────────────────────────── */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
        <div className="bg-white border border-[#E6DDCE] rounded-2xl p-4 shadow-2xs">
          <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#8C7E6E] flex items-center gap-1">
            <Layers className="w-3.5 h-3.5 text-[#9C5B3C]" /> Total Bulletins
          </span>
          <p className="text-3xl font-black font-mono text-[#221912] mt-1">{kpis.total}</p>
          <div className="flex items-center gap-2 mt-1 text-[11px] text-[#8C7E6E] font-medium">
            <span className="text-emerald-700 font-bold">{kpis.published} published</span> · <span>{kpis.drafts} drafts</span>
          </div>
        </div>

        <div className="bg-white border border-[#E6DDCE] rounded-2xl p-4 shadow-2xs">
          <span className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-800 flex items-center gap-1">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" /> Active on Floor
          </span>
          <p className="text-3xl font-black font-mono text-emerald-700 mt-1">{kpis.published}</p>
          <p className="text-[11px] text-[#8C7E6E] mt-1 font-medium">
            Ready for Line Balancing
          </p>
        </div>

        <div className="bg-white border border-[#E6DDCE] rounded-2xl p-4 shadow-2xs">
          <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#9C5B3C] flex items-center gap-1">
            <Clock className="w-3.5 h-3.5 text-[#9C5B3C]" /> Average Total SMV
          </span>
          <div className="flex items-baseline gap-1 mt-1">
            <span className="text-3xl font-black font-mono text-[#9C5B3C]">{kpis.avgSmvSec}</span>
            <span className="text-xs text-[#8C7E6E] font-bold font-mono">sec</span>
          </div>
          <p className="text-[11px] text-[#8C7E6E] mt-1 font-medium">
            Standard work content average ({kpis.avgSmvSec}s)
          </p>
        </div>

        <div className="bg-white border border-[#E6DDCE] rounded-2xl p-4 shadow-2xs">
          <span className="text-[10px] font-extrabold uppercase tracking-wider text-indigo-700 flex items-center gap-1">
            <Tag className="w-3.5 h-3.5 text-indigo-600" /> Styles Covered
          </span>
          <p className="text-3xl font-black font-mono text-indigo-700 mt-1">{kpis.linkedStylesCount}</p>
          <p className="text-[11px] text-[#8C7E6E] mt-1 font-medium">
            Styles mapped to bulletins
          </p>
        </div>
      </div>

      {/* ── 3. Main Library Workspace Card ───────────────────────────── */}
      <DataCard noPad className="border border-[#E6DDCE] shadow-[0_1px_3px_rgba(34,25,18,0.05)] rounded-2xl overflow-hidden bg-white">
        
        {/* Filter Toolbar */}
        <div className="p-4 sm:p-5 bg-[#FDFBF7] border-b border-[#E6DDCE] flex flex-col xl:flex-row xl:items-center justify-between gap-3.5">
          {/* Status Filter Pills */}
          <div className="flex items-center gap-1 bg-white p-1 rounded-xl border border-[#E6DDCE] shadow-2xs overflow-x-auto max-w-full shrink-0">
            <button
              type="button"
              onClick={() => setStatusFilter("ALL")}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                statusFilter === "ALL"
                  ? "bg-[#221912] text-white shadow-2xs"
                  : "text-[#8C7E6E] hover:text-[#221912] hover:bg-[#F6F1E8]"
              }`}
            >
              <span>All Bulletins</span>
              <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-mono font-bold ${
                statusFilter === "ALL" ? "bg-stone-700 text-white" : "bg-[#F6F1E8] text-[#8C7E6E]"
              }`}>
                {kpis.total}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setStatusFilter("PUBLISHED")}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                statusFilter === "PUBLISHED"
                  ? "bg-emerald-700 text-white shadow-2xs"
                  : "text-emerald-800 hover:bg-emerald-50"
              }`}
            >
              <span>Published</span>
              <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-mono font-extrabold ${
                statusFilter === "PUBLISHED" ? "bg-emerald-800 text-white" : "bg-emerald-100 text-emerald-800"
              }`}>
                {kpis.published}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setStatusFilter("DRAFT")}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                statusFilter === "DRAFT"
                  ? "bg-amber-600 text-white shadow-2xs"
                  : "text-amber-800 hover:bg-amber-50"
              }`}
            >
              <span>Drafts</span>
              <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-mono font-extrabold ${
                statusFilter === "DRAFT" ? "bg-amber-700 text-white" : "bg-amber-100 text-amber-800"
              }`}>
                {kpis.drafts}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setStatusFilter("ARCHIVED")}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                statusFilter === "ARCHIVED"
                  ? "bg-slate-700 text-white shadow-2xs"
                  : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              <span>Archived</span>
            </button>
          </div>

          {/* Search, Style, and Sort Filters */}
          <div className="flex items-center gap-2.5 w-full xl:w-auto flex-wrap sm:flex-nowrap">
            {/* Search Input */}
            <div className="relative flex-1 sm:w-64 min-w-[200px]">
              <Search className="w-4 h-4 text-[#8C7E6E] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search code, name, style, operation..."
                className="w-full pl-9 pr-8 py-1.5 bg-white border border-[#E6DDCE] rounded-xl text-xs font-medium text-[#221912] placeholder:text-[#8C7E6E] focus:outline-hidden focus:border-[#9C5B3C] shadow-2xs"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#8C7E6E] hover:text-[#221912]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Style Filter Dropdown */}
            <div className="w-48 shrink-0">
              <CustomSelect
                value={styleFilter}
                onChange={val => setStyleFilter(val)}
                options={[
                  { value: "ALL", label: "All Garment Styles" },
                  ...styles.map(s => ({
                    value: String(s.id),
                    label: s.styleNo,
                    sublabel: s.buyer || undefined
                  }))
                ]}
                size="sm"
              />
            </div>

            {/* Sort Selector */}
            <div className="w-44 shrink-0">
              <CustomSelect
                value={sortBy}
                onChange={val => setSortBy(val as any)}
                options={[
                  { value: "CREATED_DESC", label: "Latest First" },
                  { value: "CODE_ASC", label: "Code (A to Z)" },
                  { value: "SMV_DESC", label: "SMV (High to Low)" },
                  { value: "SMV_ASC", label: "SMV (Low to High)" }
                ]}
                size="sm"
              />
            </div>
          </div>
        </div>

        {/* ── Table Content ────────────────────────────────────────── */}
        {loading ? (
          <SkeletonTable rows={5} cols={6} />
        ) : filteredBulletins.length === 0 ? (
          <EmptyState 
            icon={<FileText className="h-8 w-8 text-[#8C7E6E]" />} 
            title="No Operation Bulletins Found" 
            description={search ? "No bulletins match your active search filters." : "Create your first operation bulletin to start engineering sequential routing."} 
            action={
              !search && canPlan && (
                <Button onClick={() => { setEditingBulletin(null); setIsFormOpen(true); }} size="sm" className="bg-[#9C5B3C] hover:bg-[#B06C49] text-white">
                  <Plus className="h-3.5 w-3.5 mr-1" /> Create Bulletin
                </Button>
              )
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#E6DDCE] bg-[#F9F7F4] text-[11px] font-bold text-[#8C7E6E] uppercase tracking-wider">
                  <th className="py-4 px-6 w-36">Bulletin Code</th>
                  <th className="py-4 px-4 min-w-[220px]">Bulletin Name &amp; Description</th>
                  <th className="py-4 px-4 min-w-[180px]">Linked Garment Styles</th>
                  <th className="py-4 px-4 w-32 text-right">Total SMV (sec)</th>
                  <th className="py-4 px-4 w-28 text-center">Operations</th>
                  <th className="py-4 px-4 w-28 text-center">Status</th>
                  <th className="py-4 px-6 text-right w-44">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E6DDCE]">
                {filteredBulletins.map((bulletin, index) => {
                  const lineCount = bulletin.lines?.length || 0;
                  const totalSmv = Number(bulletin.totalSmv) || 0;

                  return (
                    <motion.tr
                      key={bulletin.id}
                      className="hover:bg-[#FFFDFB] transition-colors group cursor-pointer"
                      onClick={() => setViewingBulletin(bulletin)}
                      initial={{ opacity: 0, y: 4 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ delay: index * 0.02, duration: 0.15 }}
                    >
                      {/* 1. Code & Version */}
                      <td className="py-4 px-6">
                        <div className="flex flex-col gap-1 items-start">
                          <span className="font-mono text-xs font-black text-[#9C5B3C] bg-[#F6F1E8] px-2.5 py-0.5 rounded-lg border border-[#E6DDCE]">
                            {bulletin.bulletinCode}
                          </span>
                          <span className="text-[10px] font-mono font-bold text-[#8C7E6E] px-1.5 py-0.2 bg-slate-100 rounded">
                            v{bulletin.version}{bulletin.revisionNumber ? ` · Rev ${String(bulletin.revisionNumber).padStart(2, "0")}` : ""}
                          </span>
                        </div>
                      </td>

                      {/* 2. Name & Description */}
                      <td className="py-4 px-4">
                        <div className="font-bold text-xs text-[#221912] group-hover:text-[#9C5B3C] transition-colors">
                          {bulletin.name}
                        </div>
                        {bulletin.description ? (
                          <div className="text-[11px] text-[#8C7E6E] mt-0.5 line-clamp-1">
                            {bulletin.description}
                          </div>
                        ) : (
                          <div className="text-[10.5px] text-[#8C7E6E] italic mt-0.5">
                            Created {bulletin.createdAt ? new Date(bulletin.createdAt).toLocaleDateString() : "recently"}
                          </div>
                        )}
                      </td>

                      {/* 3. Linked Styles */}
                      <td className="py-4 px-4">
                        <div className="flex flex-wrap gap-1">
                          {(bulletin.styles || []).slice(0, 3).map(style => (
                            <span 
                              key={style.id} 
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#F6F1E8] border border-[#E6DDCE] text-[10.5px] font-mono font-bold text-[#8C7E6E]"
                              title={style.buyer ? `Buyer: ${style.buyer}` : style.styleNo}
                            >
                              <span>{style.styleNo}</span>
                            </span>
                          ))}
                          {(bulletin.styles || []).length > 3 && (
                            <span className="inline-block px-1.5 py-0.5 rounded-md bg-[#F6F1E8] border border-[#E6DDCE] text-[10px] font-mono font-bold text-[#8C7E6E]">
                              +{(bulletin.styles || []).length - 3} more
                            </span>
                          )}
                          {(!bulletin.styles || bulletin.styles.length === 0) && (
                            <span className="text-[11px] text-[#8C7E6E] italic">Unassigned</span>
                          )}
                        </div>
                      </td>

                      {/* 4. Total SMV */}
                      <td className="py-4 px-4 text-right">
                        <span className="font-mono font-black text-sm text-[#221912]">
                          {(totalSmv * 60).toFixed(1)}
                        </span>
                        <span className="text-[10px] text-[#8C7E6E] ml-1 font-mono font-bold">sec</span>
                      </td>

                      {/* 5. Operation Count */}
                      <td className="py-4 px-4 text-center">
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-slate-100 text-slate-800 font-mono font-bold text-xs border border-slate-200">
                          <Layers className="w-3 h-3 text-slate-500" />
                          {lineCount}
                        </span>
                      </td>

                      {/* 6. Status Dropdown / Quick Switch */}
                      <td className="py-4 px-4 text-center" onClick={(e) => e.stopPropagation()}>
                        <select
                          value={bulletin.status}
                          onChange={(e) => handleStatusChange(bulletin.id!, e.target.value)}
                          disabled={!canPlan}
                          className={`text-xs font-bold px-2.5 py-1 rounded-full border cursor-pointer transition-colors shadow-2xs focus:outline-none ${
                            bulletin.status === 'PUBLISHED' || bulletin.status === 'RELEASED'
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-300 hover:bg-emerald-100'
                              : bulletin.status === 'APPROVED'
                              ? 'bg-sky-50 text-sky-800 border-sky-300 hover:bg-sky-100'
                              : bulletin.status === 'ARCHIVED' || bulletin.status === 'OBSOLETE'
                              ? 'bg-slate-100 text-slate-700 border-slate-300 hover:bg-slate-200'
                              : 'bg-amber-50 text-amber-800 border-amber-300 hover:bg-amber-100'
                          }`}
                          title="Change status (only the allowed next steps are listed)"
                        >
                          {bulletinStatusChoices(bulletin.status).map(s => (
                            <option key={s} value={s}>● {s.replace("_", " ")}</option>
                          ))}
                        </select>
                      </td>

                      {/* 7. Action Triggers */}
                      <td className="py-4 px-6 text-right" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => setViewingBulletin(bulletin)}
                            className="p-1.5 rounded-lg text-slate-500 hover:text-[#9C5B3C] hover:bg-[#F6F1E8] transition-colors cursor-pointer"
                            title="View Full Industrial Engineering Bulletin"
                          >
                            <Eye className="w-4 h-4" />
                          </button>

                          {canPlan && <>
                          <button
                            type="button"
                            onClick={() => handleEditOrRevise(bulletin)}
                            className="p-1.5 rounded-lg text-slate-500 hover:text-[#9C5B3C] hover:bg-[#F6F1E8] transition-colors cursor-pointer"
                            title={isBulletinEditable(bulletin.status) ? "Edit Bulletin" : "Locked — create a revision to change it"}
                            aria-label={isBulletinEditable(bulletin.status) ? "Edit Bulletin" : "Create revision"}
                          >
                            {isBulletinEditable(bulletin.status) ? <Edit2 className="w-4 h-4" /> : <GitBranch className="w-4 h-4" />}
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setCloningBulletin(bulletin);
                              setCloneCode(`${bulletin.bulletinCode}-COPY`);
                              setCloneName(`${bulletin.name} (Copy)`);
                            }}
                            className="p-1.5 rounded-lg text-slate-500 hover:text-indigo-600 hover:bg-indigo-50 transition-colors cursor-pointer"
                            title="Clone / Duplicate Bulletin"
                          >
                            <Copy className="w-4 h-4" />
                          </button>
                          </>}

                          <Link
                            to={`/line-balance?bulletinId=${bulletin.id}`}
                            className="p-1.5 rounded-lg text-slate-500 hover:text-emerald-700 hover:bg-emerald-50 transition-colors cursor-pointer"
                            title="Open in Line Balancing"
                          >
                            <Sliders className="w-4 h-4" />
                          </Link>

                          {canPlan && <button
                            type="button"
                            onClick={() => setDeletingBulletin(bulletin)}
                            className="p-1.5 rounded-lg text-slate-500 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                            title="Delete Bulletin"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>}
                        </div>
                      </td>
                    </motion.tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </DataCard>

      {/* ── 4. Modals & Drawers ──────────────────────────────────────── */}

      {/* Form Modal (Create / Edit) */}
      <Modal
        isOpen={isFormOpen}
        onClose={() => {
          setIsFormOpen(false);
          setEditingBulletin(null);
        }}
        title={editingBulletin ? `Edit Bulletin: ${editingBulletin.bulletinCode}` : "Create Operation Bulletin"}
        subtitle="Define the sequential routing, machine assignments, and SMV engineering."
        className="max-w-5xl"
      >
        <BulletinForm 
          styles={styles} 
          operations={operations} 
          existingBulletins={bulletins}
          initialData={editingBulletin}
          onSubmit={handleFormSubmit} 
          onCancel={() => {
            setIsFormOpen(false);
            setEditingBulletin(null);
          }} 
        />
      </Modal>

      {/* Detail Viewer Modal */}
      <BulletinDetailModal
        readOnly={!canPlan}
        bulletin={viewingBulletin}
        isOpen={!!viewingBulletin}
        onClose={() => setViewingBulletin(null)}
        onEdit={(b) => {
          setViewingBulletin(null);
          handleEditOrRevise(b);
        }}
        onClone={(b) => {
          setViewingBulletin(null);
          setCloningBulletin(b);
          setCloneCode(`${b.bulletinCode}-COPY`);
          setCloneName(`${b.name} (Copy)`);
        }}
        onDelete={(b) => {
          setDeletingBulletin(b);
        }}
        onRefresh={loadData}
      />

      {/* Clone Confirmation Modal */}
      <Modal
        isOpen={!!cloningBulletin}
        onClose={() => setCloningBulletin(null)}
        title="Clone Operation Bulletin"
        subtitle={cloningBulletin ? `Duplicating ${cloningBulletin.bulletinCode}` : ""}
        className="max-w-md"
      >
        <div className="space-y-4">
          <div className="space-y-3">
            <div className="space-y-1">
              <label className="text-[11px] font-bold uppercase text-[#8C7E6E]">New Bulletin Code</label>
              <input
                type="text"
                value={cloneCode}
                onChange={(e) => setCloneCode(e.target.value)}
                className="w-full px-3 py-2 bg-[#F6F1E8] border border-[#E6DDCE] rounded-xl text-xs font-mono font-bold text-[#221912] focus:outline-hidden focus:border-[#9C5B3C]"
                placeholder="e.g. OB-POLO-002"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-bold uppercase text-[#8C7E6E]">New Bulletin Name</label>
              <input
                type="text"
                value={cloneName}
                onChange={(e) => setCloneName(e.target.value)}
                className="w-full px-3 py-2 bg-[#F6F1E8] border border-[#E6DDCE] rounded-xl text-xs font-bold text-[#221912] focus:outline-hidden focus:border-[#9C5B3C]"
                placeholder="e.g. Polo Short Sleeve Flow (Revised)"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#E6DDCE]">
            <Button type="button" variant="ghost" onClick={() => setCloningBulletin(null)}>
              Cancel
            </Button>
            <Button type="button" variant="primary" onClick={handleExecuteClone} className="bg-indigo-600 hover:bg-indigo-700 text-white">
              Confirm &amp; Clone
            </Button>
          </div>
        </div>
      </Modal>

      {/* Delete Confirmation Modal */}
      <Modal
        isOpen={!!deletingBulletin}
        onClose={() => setDeletingBulletin(null)}
        title="Delete Operation Bulletin"
        subtitle="Permanent removal confirmation"
        className="max-w-md"
      >
        <div className="space-y-4">
          <p className="text-xs text-[#8C7E6E]">
            Are you sure you want to delete <strong className="text-[#221912]">{deletingBulletin?.bulletinCode}</strong> ({deletingBulletin?.name})? This action will permanently remove all {deletingBulletin?.lines?.length || 0} sequential operations.
          </p>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#E6DDCE]">
            <Button type="button" variant="ghost" onClick={() => setDeletingBulletin(null)}>
              Cancel
            </Button>
            <Button type="button" variant="primary" onClick={handleExecuteDelete} className="bg-rose-600 hover:bg-rose-700 text-white">
              Yes, Delete Bulletin
            </Button>
          </div>
        </div>
      </Modal>

      {/* Import Summary & Diagnostics Modal */}
      <Modal
        isOpen={!!importSummaryModal}
        onClose={() => setImportSummaryModal(null)}
        title={importSummaryModal?.success ? "Operation Bulletin Import Complete" : "Import Diagnostics & Results"}
        subtitle="Summary of imported bulletins and engineering line data"
        className="max-w-lg"
      >
        {importSummaryModal && (
          <div className="space-y-4">
            <div className={`p-4 rounded-2xl border flex items-start gap-3 ${
              importSummaryModal.success 
                ? "bg-emerald-50 border-emerald-200 text-emerald-900" 
                : "bg-amber-50 border-amber-200 text-amber-900"
            }`}>
              {importSummaryModal.success ? (
                <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
              )}
              <div>
                <h4 className="text-xs font-black uppercase tracking-wider">
                  {importSummaryModal.success ? "Import Succeeded" : "Processed with Alerts"}
                </h4>
                <p className="text-xs mt-1 leading-relaxed">
                  {importSummaryModal.success 
                    ? "Operation bulletins and associated sequence lines have been validated and imported into the library." 
                    : "Some bulletins were imported, but several rows generated notices."}
                </p>
              </div>
            </div>

            {/* Metrics Grid */}
            <div className="grid grid-cols-2 gap-2.5">
              <div className="bg-[#FAF7F2] p-3 rounded-xl border border-[#E6DDCE]">
                <span className="text-[10px] font-bold uppercase text-[#8C7E6E] block">Bulletins Created</span>
                <span className="text-xl font-black font-mono text-emerald-700">{importSummaryModal.bulletinsCreated}</span>
              </div>
              <div className="bg-[#FAF7F2] p-3 rounded-xl border border-[#E6DDCE]">
                <span className="text-[10px] font-bold uppercase text-[#8C7E6E] block">Bulletins Updated</span>
                <span className="text-xl font-black font-mono text-[#9C5B3C]">{importSummaryModal.bulletinsUpdated}</span>
              </div>
              <div className="bg-[#FAF7F2] p-3 rounded-xl border border-[#E6DDCE]">
                <span className="text-[10px] font-bold uppercase text-[#8C7E6E] block">Operations Processed</span>
                <span className="text-xl font-black font-mono text-[#221912]">{importSummaryModal.totalLinesProcessed}</span>
              </div>
              <div className="bg-[#FAF7F2] p-3 rounded-xl border border-[#E6DDCE]">
                <span className="text-[10px] font-bold uppercase text-[#8C7E6E] block">New Catalog Ops</span>
                <span className="text-xl font-black font-mono text-indigo-700">+{importSummaryModal.newOperationsCreated}</span>
              </div>
            </div>

            {importSummaryModal.newStylesCreated > 0 && (
              <p className="text-[11px] text-[#8C7E6E]">
                Auto-registered <strong className="text-[#221912]">{importSummaryModal.newStylesCreated} new styles</strong> into the style catalog.
              </p>
            )}

            {/* Errors / Warnings List */}
            {importSummaryModal.errors.length > 0 && (
              <div className="space-y-1.5">
                <span className="text-[11px] font-bold uppercase text-rose-700 block">Notices / Warnings</span>
                <div className="max-h-36 overflow-y-auto p-2.5 bg-rose-50/50 border border-rose-200 rounded-xl space-y-1 text-[11px] text-rose-800">
                  {importSummaryModal.errors.map((err, i) => (
                    <div key={i} className="flex items-start gap-1.5">
                      <span className="font-mono text-rose-500 font-bold">•</span>
                      <span>{err}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="flex items-center justify-end pt-3 border-t border-[#E6DDCE]">
              <Button 
                type="button" 
                variant="primary" 
                onClick={() => setImportSummaryModal(null)}
                className="bg-[#9C5B3C] hover:bg-[#B06C49] text-white"
              >
                Done
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Import in-progress loading indicator */}
      {isImporting && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl p-6 shadow-2xl border border-[#E6DDCE] max-w-sm w-full flex flex-col items-center text-center space-y-3">
            <RefreshCw className="w-8 h-8 text-[#9C5B3C] animate-spin" />
            <div>
              <h3 className="text-sm font-bold text-[#221912]">Importing Operation Bulletins</h3>
              <p className="text-xs text-[#8C7E6E] mt-1">Parsing all 25 fields, validating operations, and updating library...</p>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
