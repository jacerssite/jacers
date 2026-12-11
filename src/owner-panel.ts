// — Vslxped
export interface ControlSection {
    id: string;
    title: string;
    description: string;
    group: string;
    panel: HTMLElement;
    onOpen?: () => void;
}

// Keep navigation separate from the settings themselves so sections are
// explicitly assigned, instead of guessing from the text in each control.
export function createControlNavigation(sections: ControlSection[], onSelect: (section: ControlSection) => void) {
    const nav = document.createElement("nav");
    nav.className = "tester-sidebar";
    nav.setAttribute("aria-label", "Control center sections");
    const buttons = new Map<string, HTMLButtonElement>();
    // Sections are added by role, so the same group can appear more than once
    // in the list. Gather each group under a single heading, in the order the
    // group first appears.
    const groups = new Map<string, HTMLElement>();
    sections.forEach((section) => {
        let group = groups.get(section.group);
        if (!group) {
            group = document.createElement("div");
            group.className = "tester-sidebar-group";
            const heading = document.createElement("p");
            heading.className = "tester-sidebar-heading";
            heading.textContent = section.group;
            group.append(heading);
            groups.set(section.group, group);
            nav.append(group);
        }
        const button = document.createElement("button");
        button.type = "button";
        button.className = "tester-section-button";
        button.textContent = section.title;
        button.dataset.section = section.id;
        button.addEventListener("click", () => onSelect(section));
        buttons.set(section.id, button);
        group.append(button);
    });
    return {
        nav,
        select(id: string) {
            buttons.forEach((button, candidate) => {
                const selected = candidate === id;
                button.classList.toggle("selected", selected);
                if (selected) button.setAttribute("aria-current", "page");
                else button.removeAttribute("aria-current");
            });
        },
    };
}
