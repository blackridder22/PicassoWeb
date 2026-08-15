document.documentElement.classList.add("motion-ready");

const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const finePointer = window.matchMedia("(hover: hover) and (pointer: fine)");

function setupNavigation() {
  const toggle = document.querySelector("[data-menu-toggle]");
  const menu = document.querySelector("[data-menu]");

  if (!(toggle instanceof HTMLButtonElement) || !(menu instanceof HTMLElement)) return;

  const closeMenu = () => {
    toggle.setAttribute("aria-expanded", "false");
    toggle.setAttribute("aria-label", "Open navigation");
    menu.classList.remove("is-open");
    document.body.classList.remove("nav-open");
  };

  const openMenu = () => {
    toggle.setAttribute("aria-expanded", "true");
    toggle.setAttribute("aria-label", "Close navigation");
    menu.classList.add("is-open");
    document.body.classList.add("nav-open");
  };

  toggle.addEventListener("click", () => {
    const isOpen = toggle.getAttribute("aria-expanded") === "true";
    if (isOpen) closeMenu();
    else openMenu();
  });

  menu.addEventListener("click", (event) => {
    if (event.target instanceof Element && event.target.closest("a")) closeMenu();
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeMenu();
  });

  window.matchMedia("(min-width: 821px)").addEventListener("change", (event) => {
    if (event.matches) closeMenu();
  });
}

function setupReveals() {
  const revealElements = [...document.querySelectorAll("[data-reveal]")];
  if (!revealElements.length) return;

  if (reduceMotion.matches || !("IntersectionObserver" in window)) {
    revealElements.forEach((element) => element.classList.add("is-visible"));
    return;
  }

  const observer = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add("is-visible");
        observer.unobserve(entry.target);
      });
    },
    {
      threshold: 0.16,
      rootMargin: "0px 0px -7% 0px",
    },
  );

  revealElements.forEach((element) => observer.observe(element));
}

function setupInspector() {
  const inspector = document.querySelector("[data-inspector]");
  if (!(inspector instanceof HTMLElement)) return;

  const tabs = [...inspector.querySelectorAll("[data-inspection-tab]")];
  const panels = [...inspector.querySelectorAll("[data-inspection-panel]")];
  const image = inspector.querySelector("[data-inspection-image]");

  if (!(image instanceof HTMLElement)) return;

  const selectTab = (nextTab) => {
    if (!(nextTab instanceof HTMLButtonElement)) return;
    const nextLayer = nextTab.dataset.inspectionTab;
    if (!nextLayer) return;

    tabs.forEach((tab) => {
      const active = tab === nextTab;
      tab.classList.toggle("is-active", active);
      tab.setAttribute("aria-selected", String(active));
      tab.setAttribute("tabindex", active ? "0" : "-1");
    });

    panels.forEach((panel) => {
      const active = panel.getAttribute("data-inspection-panel") === nextLayer;
      panel.classList.toggle("is-active", active);
      panel.toggleAttribute("hidden", !active);
    });

    image.setAttribute("data-inspection-image", nextLayer);
  };

  tabs.forEach((tab, index) => {
    tab.addEventListener("click", () => selectTab(tab));
    tab.addEventListener("keydown", (event) => {
      if (!["ArrowDown", "ArrowRight", "ArrowUp", "ArrowLeft", "Home", "End"].includes(event.key)) {
        return;
      }

      event.preventDefault();
      let nextIndex = index;
      if (event.key === "ArrowDown" || event.key === "ArrowRight") nextIndex = (index + 1) % tabs.length;
      if (event.key === "ArrowUp" || event.key === "ArrowLeft") nextIndex = (index - 1 + tabs.length) % tabs.length;
      if (event.key === "Home") nextIndex = 0;
      if (event.key === "End") nextIndex = tabs.length - 1;

      const nextTab = tabs[nextIndex];
      selectTab(nextTab);
      nextTab.focus();
    });
  });
}

function setupTilt() {
  const frame = document.querySelector("[data-tilt]");
  if (!(frame instanceof HTMLElement) || reduceMotion.matches || !finePointer.matches) return;

  let pendingFrame = 0;
  let nextTransform = "";

  const commitTransform = () => {
    frame.style.transform = nextTransform;
    pendingFrame = 0;
  };

  frame.addEventListener("pointermove", (event) => {
    const bounds = frame.getBoundingClientRect();
    const x = (event.clientX - bounds.left) / bounds.width - 0.5;
    const y = (event.clientY - bounds.top) / bounds.height - 0.5;
    nextTransform = `perspective(1200px) rotateX(${(-y * 2.4).toFixed(2)}deg) rotateY(${(x * 3.2).toFixed(2)}deg) translate3d(0, -2px, 0)`;

    if (!pendingFrame) pendingFrame = window.requestAnimationFrame(commitTransform);
  });

  frame.addEventListener("pointerleave", () => {
    if (pendingFrame) window.cancelAnimationFrame(pendingFrame);
    pendingFrame = 0;
    frame.style.transform = "";
  });
}

function setupCopyCommand() {
  const command = document.querySelector("[data-command-text]");
  const button = document.querySelector("[data-copy-command]");

  if (!(command instanceof HTMLElement) || !(button instanceof HTMLButtonElement)) return;

  let resetTimer = 0;

  button.addEventListener("click", async () => {
    const value = command.textContent?.trim();
    if (!value) return;

    try {
      await navigator.clipboard.writeText(value);
      button.textContent = "Copied";
    } catch {
      button.textContent = "Select text";
      const selection = window.getSelection();
      const range = document.createRange();
      range.selectNodeContents(command);
      selection?.removeAllRanges();
      selection?.addRange(range);
    }

    window.clearTimeout(resetTimer);
    resetTimer = window.setTimeout(() => {
      button.textContent = "Copy";
    }, 1600);
  });
}

setupNavigation();
setupReveals();
setupInspector();
setupTilt();
setupCopyCommand();
