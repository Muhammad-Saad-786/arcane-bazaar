import { useT } from "../../stores/useLanguageStore";
import { Link } from "react-router-dom";
import { FiGithub, FiYoutube, FiInstagram, FiTwitter } from "react-icons/fi";
import { SiDiscord, SiTiktok } from "react-icons/si";
import Logo from "../shared/Logo";

const footerLinks = {
  marketplace: {
    title: "Marketplace",
    links: [
      { label: "Browse All", href: "/marketplace" },
      { label: "Game Accounts", href: "/marketplace?type=account" },
      { label: "Top Up", href: "/marketplace?type=topup" },
      { label: "Boosting", href: "/marketplace?type=boosting" },
    ],
  },
  popular: {
    title: "Popular Games",
    links: [
      { label: "Mobile Legends", href: "/marketplace?game=mobile-legends" },
      { label: "Fortnite", href: "/marketplace?game=fortnite" },
      { label: "Valorant", href: "/marketplace?game=valorant" },
      { label: "GTA 5", href: "/marketplace?game=gta-5" },
    ],
  },
  support: {
    title: "Support",
    links: [
      { label: "Help Center", href: "/help" },
      { label: "Order help", href: "/dashboard/orders" },
      { label: "Trust and safety", href: "/safety" },
      { label: "Contact support", href: "/dashboard/support" },
      { label: "Become a Seller", href: "/become-seller" },
    ],
  },
  account: {
    title: "My account",
    links: [
      { label: "Saved listings", href: "/saved" },
      { label: "Messages", href: "/dashboard/messages" },
      { label: "Wallet", href: "/dashboard/wallet" },
      { label: "Seller dashboard", href: "/seller-dashboard" },
    ],
  },
};

const socialLinks = [
  {
    icon: SiDiscord,
    href: "https://discord.gg/arcanebazaar",
    label: "Discord",
    color: "hover:text-[#5865F2] hover:border-[#5865F2]/30",
  },
  {
    icon: FiYoutube,
    href: "https://youtube.com/@arcanebazaar",
    label: "Youtube",
    color: "hover:text-[#FF0000] hover:border-[#FF0000]/30",
  },
  {
    icon: FiInstagram,
    href: "https://instagram.com/arcanebazaar",
    label: "Instagram",
    color: "hover:text-[#E4405F] hover:border-[#E4405F]/30",
  },
  {
    icon: FiTwitter,
    href: "https://twitter.com/arcanebazaar",
    label: "Twitter",
    color: "hover:text-[#1DA1F2] hover:border-[#1DA1F2]/30",
  },
  {
    icon: SiTiktok,
    href: "https://tiktok.com/@arcanebazaar",
    label: "TikTok",
    color: "hover:text-white hover:border-white/30",
  },
  {
    icon: FiGithub,
    href: "https://github.com/arcanebazaar",
    label: "Github",
    color: "hover:text-white hover:border-white/30",
  },
];

export default function Footer() {
  const t = useT();
  return (
    <footer className="bg-arcane-surface border-t border-arcane-border mt-auto">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 sm:py-16">
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-8">
          {/* Brand */}
          <div className="col-span-2 sm:col-span-3 lg:col-span-1">
            <Logo size="md" />
            <p className="mt-3 text-text-muted text-sm leading-relaxed">
              Browse gaming accounts, currency, top-ups, items and boosting
              services.
            </p>

            {/* Google Badge */}
            <a
              href="https://www.google.com/preferences/source?q=zazastore.games&utm_source=marketplace&utm_medium=cta&utm_campaign=google_preferred_src&utm_content=footer"
              target="_blank"
              rel="noopener noreferrer"
              className="mt-4 p-3 rounded-xl bg-arcane-dark/50 border border-arcane-border inline-block hover:border-arcane-purple/30 hover:bg-arcane-purple/5 transition-all cursor-pointer group"
            >
              <div className="flex items-center gap-2">
                <img
                  src="/google.png"
                  alt="Google"
                  className="h-5 w-auto"
                  onError={(e) => {
                    e.target.style.display = "none";
                  }}
                />
                <div>
                  <p className="text-xs text-text-muted group-hover:text-text-secondary transition-colors">
                    Preferred source on
                  </p>
                  <p className="text-xs text-white font-medium group-hover:text-arcane-gold-light transition-colors">
                    Google
                  </p>
                </div>
              </div>
            </a>

            {/* Social Links */}
            <div className="flex items-center gap-2 mt-4 flex-wrap">
              {socialLinks.map((social) => (
                <a
                  key={social.label}
                  href={social.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={social.label}
                  className={`p-2.5 rounded-xl bg-arcane-dark border border-arcane-border text-text-muted transition-all ${social.color}`}
                >
                  <social.icon className="w-4 h-4" />
                </a>
              ))}
            </div>
          </div>

          {/* Links */}
          {Object.values(footerLinks).map((section) => (
            <div key={section.title}>
              <h3 className="text-sm font-semibold text-white uppercase tracking-wider mb-4">
                {t(section.title)}
              </h3>
              <ul className="space-y-2.5">
                {section.links.map((link) => (
                  <li key={link.label}>
                    <Link
                      to={link.href}
                      className="text-sm text-text-muted hover:text-arcane-gold-light transition-colors"
                    >
                      {t(
                        {
                          "Browse All": "View all",
                          "Game Accounts": "Accounts",
                          "Top Up": "Top-ups",
                          "Help Center": "Help center",
                          "Become a Seller": "Start selling",
                          "Seller dashboard": "Dashboard",
                          "Trust and safety": "Safety center",
                          "Order help": "Order support",
                        }[link.label] || link.label,
                      )}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        {/* Bottom Bar */}
        <div className="mt-12 pt-6 border-t border-arcane-border flex flex-col sm:flex-row items-center justify-between gap-3">
          <p className="text-xs text-text-muted text-center sm:text-left">
            © {new Date().getFullYear()} Zaza Store. All rights reserved. Not
            affiliated with any game publisher.
          </p>
          <Link
            to="/help/article/refund-return-policy"
            className="text-xs text-text-muted hover:text-white"
          >
            Refunds and returns
          </Link>
        </div>
      </div>
    </footer>
  );
}
