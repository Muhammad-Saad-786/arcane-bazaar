import { useState, useRef, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { HiOutlineCheck, HiOutlineGlobe } from "react-icons/hi";
import useLanguageStore from "../../stores/useLanguageStore";

export default function LanguageSelector() {
  const [isOpen, setIsOpen] = useState(false);
  const dropdownRef = useRef(null);
  const { languages, currentLang, setLanguage, getCurrentLanguage } =
    useLanguageStore();
  const current = getCurrentLanguage();

  useEffect(() => {
    const handleClick = (e) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target))
        setIsOpen(false);
    };
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, []);

  return (
    <div onKeyDown={e=>{if(e.key==="Escape")setIsOpen(false)}} ref={dropdownRef} className="relative">
      <button
        aria-label={"Language · "+current.name} aria-expanded={isOpen} onClick={() => setIsOpen(!isOpen)}
        className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-arcane-surface border border-arcane-border hover:border-arcane-purple/30 transition-all text-sm"
      >
        <HiOutlineGlobe className="w-4 h-4 text-text-muted" />
        <span className="text-white text-xs font-medium hidden sm:inline">
          {current?.code.toUpperCase()}
        </span>
      </button>

      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0, y: 10, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.95 }}
            transition={{ duration: 0.15 }}
            className="absolute end-0 top-full mt-2 w-48 bg-arcane-elevated border border-arcane-border rounded-2xl shadow-2xl z-50 overflow-hidden"
          >
            <div className="p-2">
              {languages.map((lang) => (
                <button
                  key={lang.code} lang={lang.code} aria-pressed={currentLang===lang.code}
                  onClick={() => {
                    setLanguage(lang.code);
                    setIsOpen(false);
                  }}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm transition-all text-white hover:bg-arcane-surface ${
                    currentLang === lang.code ? "bg-arcane-purple/20" : ""
                  }`}
                >
                  <span className="text-xs uppercase text-zinc-400 w-6">{lang.code}</span>
                  <span className="flex-1 text-start">{lang.name}</span>
                  {currentLang === lang.code && (
                    <HiOutlineCheck className="w-4 h-4 text-arcane-purple" />
                  )}
                </button>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
