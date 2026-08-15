const menuButton = document.querySelector("[data-docs-menu]");
const sidebar = document.querySelector("#docs-sidebar");

const closeMenu = () => {
  if (!menuButton || !sidebar) return;
  menuButton.setAttribute("aria-expanded", "false");
  document.body.classList.remove("docs-menu-open");
};

if (menuButton && sidebar) {
  menuButton.addEventListener("click", () => {
    const open = menuButton.getAttribute("aria-expanded") === "true";
    menuButton.setAttribute("aria-expanded", String(!open));
    document.body.classList.toggle("docs-menu-open", !open);
  });

  sidebar.addEventListener("click", (event) => {
    if (event.target.closest("a")) closeMenu();
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeMenu();
  });

  matchMedia("(min-width: 821px)").addEventListener("change", (event) => {
    if (event.matches) closeMenu();
  });
}

for (const button of document.querySelectorAll("[data-copy-code]")) {
  button.addEventListener("click", async () => {
    const code = button.closest(".docs-code")?.querySelector("code")?.textContent;
    if (!code) return;

    try {
      await navigator.clipboard.writeText(code);
      button.textContent = "Copied";
      window.setTimeout(() => {
        button.textContent = "Copy";
      }, 1400);
    } catch {
      button.textContent = "Select";
    }
  });
}

const tocLinks = [...document.querySelectorAll("[data-toc-link]")];
const headings = tocLinks
  .map((link) => document.querySelector(link.getAttribute("href")))
  .filter(Boolean);

if (headings.length && "IntersectionObserver" in window) {
  const observer = new IntersectionObserver(
    (entries) => {
      const current = entries.find((entry) => entry.isIntersecting);
      if (!current) return;
      for (const link of tocLinks) {
        link.classList.toggle("is-active", link.getAttribute("href") === `#${current.target.id}`);
      }
    },
    { rootMargin: "-18% 0px -72%", threshold: 0 },
  );

  headings.forEach((heading) => observer.observe(heading));
}
