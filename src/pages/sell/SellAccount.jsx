import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import { HiOutlineArrowLeft, HiOutlineArrowRight, HiOutlineCheck } from "react-icons/hi";
import useAuthStore from "../../stores/useAuthStore";
import useCreateListingStore from "../../stores/useCreateListingStore";
import GameSelectStep from "../../components/sell/GameSelectStep";
import CategorySelectStep from "../../components/sell/CategorySelectStep";
import ListingDetailsStep from "../../components/sell/ListingDetailsStep";
import PreviewStep from "../../components/sell/PreviewStep";
import Button from "../../components/ui/Button";

const steps = ["Select Game", "Category", "Details", "Preview"];

export default function SellAccount() {
  const {
    loadListing,
    restoreDraft,
    currentStep,
    totalSteps,
    loading,
    fetchGames,
    nextStep,
    prevStep,
    validateCurrentStep,
    submitListing,
    reset,
  } = useCreateListingStore();
  const navigate = useNavigate();

  const [params] = useSearchParams();
  const listingId = params.get("edit") || params.get("duplicate");
  const mode = params.has("edit")
    ? "edit"
    : params.has("duplicate")
      ? "duplicate"
      : "create";
  const userId = useAuthStore((state) => state.user?.id);
  const draftKey = "arcane_listing_v1:" + userId;
  const [ready, setReady] = useState(false);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let unsubscribe;
    async function open() {
      reset();
      const games = await fetchGames();
      if (signal.aborted) return;
      if (!games.length) return setReady(null);
      if (mode !== "create") {
        const result = await loadListing(listingId, mode, signal);
        if (!signal.aborted) setReady(result.success || null);
        return;
      }

      try {
        const draft = JSON.parse(sessionStorage.getItem(draftKey));
        if (draft && (await restoreDraft(draft, signal))) {
          setNotice("Draft restored. Reattach any images before publishing.");
        }
      } catch {
        if (!signal.aborted) setNotice("Draft storage is unavailable.");
      }
      if (signal.aborted) return;
      unsubscribe = useCreateListingStore.subscribe(({ formData }, previous) => {
        if (formData === previous.formData || !formData.category_id) return;
        try {
          sessionStorage.setItem(draftKey, JSON.stringify({ ...formData, images: [] }));
          setNotice(
            "Draft saved in this tab. Images need to be reattached after a reload.",
          );
        } catch {
          setNotice("Draft couldn't be saved in this browser.");
        }
      });
      setReady(true);
    }
    open();
    return () => {
      controller.abort();
      unsubscribe?.();
      reset();
    };
  }, [draftKey, listingId, mode, fetchGames, loadListing, restoreDraft, reset]);

  const clearDraft = () => {
    try {
      sessionStorage.removeItem(draftKey);
      setNotice("");
    } catch {
      setNotice("Draft storage is unavailable.");
    }
  };

  if (!ready)
    return (
      <div
        role="status"
        className="min-h-screen grid place-content-center text-center gap-4"
      >
        {ready === null ? (
          <>
            <p>Couldn't open the listing editor.</p>
            <button className="btn-gold" onClick={() => window.location.reload()}>
              Retry
            </button>
            <Link to="/seller-dashboard/listings">Back to listings</Link>
          </>
        ) : (
          "Preparing listing editor..."
        )}
      </div>
    );

  const handleNext = () => {
    // Validate current step before advancing
    if (validateCurrentStep()) {
      nextStep();
    }
  };

  const handleSubmit = async () => {
    const result = await submitListing();
    if (result.success) {
      if (mode === "create") clearDraft();
      reset();
      navigate("/seller-dashboard/listings");
    }
  };

  return (
    <div className="min-h-screen bg-[#141319] pt-8 sm:pt-14 pb-20">
      <div className="max-w-4xl mx-auto px-4">
        {/* Header */}
        <div className="text-center mb-8">
          <h1 className="text-2xl sm:text-3xl font-display font-extrabold text-white">
            {mode === "edit"
              ? "Edit listing"
              : mode === "duplicate"
                ? "Duplicate listing"
                : "Create listing"}
          </h1>
          <p className="text-text-muted text-sm mt-2">
            Fill in the details to list your game assets or services for sale
          </p>
        </div>

        {notice && (
          <div className="flex justify-between items-center gap-3 mb-5 text-xs text-text-secondary rounded-xl p-3 bg-arcane-surface">
            <span role="status">{notice}</span>
            <button
              disabled={loading}
              className="shrink-0 text-amber-300"
              onClick={() => {
                if (window.confirm("Discard this draft and start over?")) {
                  clearDraft();
                  reset();
                }
              }}
            >
              Discard draft
            </button>
          </div>
        )}
        <p className="sm:hidden text-center text-sm mb-3">
          Step {currentStep} of {totalSteps} · {steps[currentStep - 1]}
        </p>
        {/* Step Indicator */}
        <div className="flex items-center justify-center gap-2 sm:gap-4 mb-8">
          {steps.map((step, i) => (
            <div key={step} className="flex items-center gap-2">
              <div
                className={`w-8 h-8 sm:w-10 sm:h-10 rounded-full flex items-center justify-center text-sm font-bold transition-all ${
                  i + 1 <= currentStep
                    ? "bg-arcane-gold text-[#141319]"
                    : "bg-[#1E1D24] text-text-muted"
                }`}
              >
                {i + 1 < currentStep ? "✓" : i + 1}
              </div>
              <span
                className={`hidden sm:block text-sm ${
                  i + 1 <= currentStep ? "text-arcane-gold font-medium" : "text-text-muted"
                }`}
              >
                {step}
              </span>
              {i < steps.length - 1 && (
                <div
                  className={`w-4 sm:w-8 h-0.5 ${
                    i + 1 < currentStep ? "bg-arcane-gold" : "bg-[#2A2932]"
                  }`}
                />
              )}
            </div>
          ))}
        </div>

        {/* Form Card */}
        <div className="glass-card p-6 sm:p-8 bg-[#18171E] border border-[#2A2932] rounded-2xl">
          <AnimatePresence mode="wait">
            <motion.div
              key={currentStep}
              initial={{ opacity: 0, x: 20 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -20 }}
              transition={{ duration: 0.2 }}
            >
              {currentStep === 1 && <GameSelectStep />}
              {currentStep === 2 && <CategorySelectStep />}
              {currentStep === 3 && <ListingDetailsStep />}
              {currentStep === 4 && <PreviewStep />}
            </motion.div>
          </AnimatePresence>

          {/* Navigation Controls */}
          <div className="flex items-center justify-between mt-8 pt-6 border-t border-[#2A2932]">
            <button
              type="button"
              onClick={
                currentStep === 1 ? () => navigate("/seller-dashboard/listings") : prevStep
              }
              className="flex items-center gap-2 text-sm text-text-muted hover:text-white transition-colors"
            >
              <HiOutlineArrowLeft className="w-4 h-4" />{" "}
              {currentStep === 1 ? "Cancel" : "Back"}
            </button>

            {currentStep < totalSteps ? (
              <Button onClick={handleNext} variant="gold" size="md">
                Next <HiOutlineArrowRight className="w-4 h-4" />
              </Button>
            ) : (
              <Button onClick={handleSubmit} variant="gold" size="lg" disabled={loading}>
                {loading ? (
                  "Publishing..."
                ) : (
                  <>
                    <HiOutlineCheck className="w-5 h-5" />{" "}
                    {mode === "edit" ? "Save changes" : "Publish listing"}
                  </>
                )}
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
