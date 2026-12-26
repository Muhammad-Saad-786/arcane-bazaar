import { useState } from "react";
import { useOutletContext } from "react-router-dom";
import toast from "react-hot-toast";
import { BookOpen, FileText, Globe2, HelpCircle, Plus } from "lucide-react";
import { adminPost, fmtDate, useAdminData } from "../../lib/adminApi";
import {
  AdminTabs,
  DataTable,
  DetailDrawer,
  ErrorBlock,
  LoadingBlock,
  PageHeader,
  SectionCard,
  StatCard,
  StatusBadge,
} from "../../components/admin/AdminUI";

const EMPTY_ARTICLE = { id: "", title: "", slug: "", category: "faq", content: "", author: "", is_published: true };
const EMPTY_FAQ = { id: "", question: "", category: "general", content: "", is_active: true };

export default function AdminContent() {
  const { reloadToken } = useOutletContext();
  const { loading, data, error, reload } = useAdminData("content", {}, reloadToken);
  const [tab, setTab] = useState("articles");
  const [articleDrawer, setArticleDrawer] = useState(false);
  const [articleForm, setArticleForm] = useState(EMPTY_ARTICLE);
  const [faqDrawer, setFaqDrawer] = useState(false);
  const [faqForm, setFaqForm] = useState(EMPTY_FAQ);
  const [settingsDraft, setSettingsDraft] = useState(null);
  const [busy, setBusy] = useState(false);

  const articles = data?.articles || [];
  const faqs = data?.faqs || [];
  const seoContent = data?.seoContent || [];
  const srv = data?.contentSettings || {};

  const cms = settingsDraft ?? {
    hero_announcement: srv.hero_announcement || "",
    maintenance_banner: srv.maintenance_banner || "",
    terms_version: srv.terms_version || "2026.1",
    privacy_version: srv.privacy_version || "2026.1",
    refund_policy_version: srv.refund_policy_version || "2026.1",
    seller_rules_version: srv.seller_rules_version || "2026.1",
  };

  async function saveArticle(e) {
    e.preventDefault();
    setBusy(true);
    try {
      await adminPost("content", { action: "upsert_article", ...articleForm });
      toast.success("Article saved.");
      setArticleDrawer(false);
      reload();
    } catch (err) {
      toast.error(err?.message || "Failed to save article.");
    } finally {
      setBusy(false);
    }
  }

  async function saveFaq(e) {
    e.preventDefault();
    setBusy(true);
    try {
      await adminPost("content", { action: "upsert_faq", ...faqForm });
      toast.success("FAQ saved.");
      setFaqDrawer(false);
      reload();
    } catch (err) {
      toast.error(err?.message || "Failed to save FAQ.");
    } finally {
      setBusy(false);
    }
  }

  async function saveCmsSettings(e) {
    e.preventDefault();
    setBusy(true);
    try {
      await adminPost("content", {
        action: "update_content_settings",
        settings: { ...srv, ...cms },
      });
      toast.success("Site content & policy settings saved.");
      setSettingsDraft(null);
      reload();
    } catch (err) {
      toast.error(err?.message || "Save failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Website Content Management"
        subtitle="Manage Help Center articles, FAQs, SEO metadata, homepage announcements, and legal policy versions."
        actions={
          <>
            <button
              type="button"
              className="adm-btn"
              onClick={() => {
                setFaqForm(EMPTY_FAQ);
                setFaqDrawer(true);
              }}
            >
              <Plus size={14} /> New FAQ
            </button>
            <button
              type="button"
              className="adm-btn adm-btn-primary"
              onClick={() => {
                setArticleForm(EMPTY_ARTICLE);
                setArticleDrawer(true);
              }}
            >
              <Plus size={14} /> New Article
            </button>
          </>
        }
      />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <StatCard label="Help Articles" value={articles.length} sub={`${articles.filter((a) => a.is_published).length} published`} icon={BookOpen} tone="info" />
        <StatCard label="Knowledge Base FAQs" value={faqs.length} icon={HelpCircle} tone="success" />
        <StatCard label="SEO Entries" value={seoContent.length} icon={Globe2} />
        <StatCard label="Policy Version" value={cms.terms_version} sub={`Refunds v${cms.refund_policy_version}`} icon={FileText} />
      </div>

      <AdminTabs
        active={tab}
        onChange={setTab}
        tabs={[
          { key: "articles", label: "Help Center Articles", count: articles.length },
          { key: "faqs", label: "FAQs & Knowledge Base", count: faqs.length },
          { key: "seo", label: "SEO Metadata", count: seoContent.length },
          { key: "banners", label: "Banners & Policies" },
        ]}
      />

      {error ? (
        <ErrorBlock message={error} onRetry={reload} />
      ) : loading && !data ? (
        <LoadingBlock />
      ) : tab === "articles" ? (
        <DataTable
          tableId="cms-articles"
          rows={articles}
          searchPlaceholder="Search title, slug, category..."
          searchFields={["title", "slug", "category", "author"]}
          onRowClick={(r) => {
            setArticleForm({
              id: r.id,
              title: r.title || "",
              slug: r.slug || "",
              category: r.category || "faq",
              content: r.content || "",
              author: r.author || "",
              is_published: Boolean(r.is_published),
            });
            setArticleDrawer(true);
          }}
          columns={[
            { key: "title", label: "Title" },
            { key: "slug", label: "Slug", render: (r) => <span className="font-mono text-xs">{r.slug}</span> },
            { key: "category", label: "Category", render: (r) => <StatusBadge value={r.category} /> },
            { key: "is_published", label: "Status", render: (r) => <StatusBadge value={r.is_published ? "active" : "pending"} /> },
            { key: "updated_at", label: "Updated", render: (r) => fmtDate(r.updated_at) },
          ]}
        />
      ) : tab === "faqs" ? (
        <DataTable
          tableId="cms-faqs"
          rows={faqs}
          searchPlaceholder="Search FAQ question or content..."
          searchFields={["question", "category", "content"]}
          onRowClick={(r) => {
            setFaqForm({
              id: r.id,
              question: r.question || "",
              category: r.category || "general",
              content: r.content || "",
              is_active: r.is_active !== false,
            });
            setFaqDrawer(true);
          }}
          columns={[
            { key: "question", label: "Question" },
            { key: "category", label: "Category", render: (r) => <StatusBadge value={r.category || "general"} /> },
            { key: "is_active", label: "Status", render: (r) => <StatusBadge value={r.is_active !== false ? "active" : "cancelled"} /> },
            { key: "updated_at", label: "Updated", render: (r) => fmtDate(r.updated_at) },
          ]}
        />
      ) : tab === "seo" ? (
        <DataTable
          tableId="cms-seo"
          rows={seoContent}
          searchPlaceholder="Search category, title, hero, description..."
          searchFields={["category_type", "title", "hero_title", "meta_description"]}
          columns={[
            { key: "category_type", label: "Category / Scope", render: (r) => <StatusBadge value={r.category_type || "page"} /> },
            { key: "title", label: "SEO Title", render: (r) => r.title || r.hero_title || "—" },
            { key: "meta_description", label: "Meta Description", render: (r) => <span className="truncate max-w-sm block">{r.meta_description || "—"}</span> },
            { key: "updated_at", label: "Updated", render: (r) => fmtDate(r.updated_at) },
          ]}
        />
      ) : (
        <SectionCard title="Announcements, Maintenance Banners & Legal Policy Versions" subtitle="Persisted in platform CMS configuration">
          <form onSubmit={saveCmsSettings} className="grid grid-cols-1 md:grid-cols-2 gap-4 max-w-3xl text-xs">
            <label className="space-y-1 md:col-span-2">
              <span style={{ color: "var(--adm-text-2)" }}>Homepage Announcement Banner (blank = hidden)</span>
              <input
                className="adm-input w-full"
                placeholder="e.g. Zero seller commission weekend now live!"
                value={cms.hero_announcement}
                onChange={(e) => setSettingsDraft({ ...cms, hero_announcement: e.target.value })}
              />
            </label>
            <label className="space-y-1 md:col-span-2">
              <span style={{ color: "var(--adm-text-2)" }}>Maintenance Notice Banner</span>
              <input
                className="adm-input w-full"
                placeholder="e.g. Scheduled payment maintenance Sunday 02:00 UTC"
                value={cms.maintenance_banner}
                onChange={(e) => setSettingsDraft({ ...cms, maintenance_banner: e.target.value })}
              />
            </label>
            {[
              ["Terms of Service Version", "terms_version"],
              ["Privacy Policy Version", "privacy_version"],
              ["Refund Policy Version", "refund_policy_version"],
              ["Seller Rules Version", "seller_rules_version"],
            ].map(([label, key]) => (
              <label key={key} className="space-y-1">
                <span style={{ color: "var(--adm-text-2)" }}>{label}</span>
                <input
                  className="adm-input w-full"
                  value={cms[key]}
                  onChange={(e) => setSettingsDraft({ ...cms, [key]: e.target.value })}
                />
              </label>
            ))}
            <div className="md:col-span-2 flex justify-end">
              <button type="submit" className="adm-btn adm-btn-primary" disabled={busy}>
                {busy ? "Saving..." : "Save Content Settings"}
              </button>
            </div>
          </form>
        </SectionCard>
      )}

      <DetailDrawer
        open={articleDrawer}
        title={articleForm.id ? "Edit Help Article" : "New Help Article"}
        onClose={() => setArticleDrawer(false)}
      >
        <form onSubmit={saveArticle} className="space-y-3 text-xs">
          <label className="block space-y-1">
            <span>Title</span>
            <input required className="adm-input w-full" value={articleForm.title} onChange={(e) => setArticleForm({ ...articleForm, title: e.target.value })} />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1">
              <span>URL Slug</span>
              <input className="adm-input w-full font-mono" placeholder="auto-from-title" value={articleForm.slug} onChange={(e) => setArticleForm({ ...articleForm, slug: e.target.value })} />
            </label>
            <label className="space-y-1">
              <span>Category</span>
              <select className="adm-select w-full" value={articleForm.category} onChange={(e) => setArticleForm({ ...articleForm, category: e.target.value })}>
                <option value="faq">FAQ</option>
                <option value="buying">Buying</option>
                <option value="selling">Selling</option>
                <option value="payments">Payments & Escrow</option>
                <option value="safety">Trust & Safety</option>
                <option value="legal">Legal & Policies</option>
              </select>
            </label>
          </div>
          <label className="block space-y-1">
            <span>Markdown / Article Body</span>
            <textarea required rows={10} className="adm-textarea w-full" value={articleForm.content} onChange={(e) => setArticleForm({ ...articleForm, content: e.target.value })} />
          </label>
          <label className="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={articleForm.is_published} onChange={(e) => setArticleForm({ ...articleForm, is_published: e.target.checked })} />
            <span>Published to Help Center</span>
          </label>
          <button type="submit" className="adm-btn adm-btn-primary w-full" disabled={busy}>
            Save Article
          </button>
        </form>
      </DetailDrawer>

      <DetailDrawer
        open={faqDrawer}
        title={faqForm.id ? "Edit Knowledge Base FAQ" : "New Knowledge Base FAQ"}
        onClose={() => setFaqDrawer(false)}
      >
        <form onSubmit={saveFaq} className="space-y-3 text-xs">
          <label className="block space-y-1">
            <span>Question</span>
            <input required className="adm-input w-full" value={faqForm.question} onChange={(e) => setFaqForm({ ...faqForm, question: e.target.value })} />
          </label>
          <label className="block space-y-1">
            <span>Category</span>
            <input className="adm-input w-full" value={faqForm.category} onChange={(e) => setFaqForm({ ...faqForm, category: e.target.value })} />
          </label>
          <label className="block space-y-1">
            <span>Answer Content</span>
            <textarea required rows={8} className="adm-textarea w-full" value={faqForm.content} onChange={(e) => setFaqForm({ ...faqForm, content: e.target.value })} />
          </label>
          <label className="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={faqForm.is_active} onChange={(e) => setFaqForm({ ...faqForm, is_active: e.target.checked })} />
            <span>Active in Support Knowledge Base</span>
          </label>
          <button type="submit" className="adm-btn adm-btn-primary w-full" disabled={busy}>
            Save FAQ
          </button>
        </form>
      </DetailDrawer>
    </div>
  );
}
