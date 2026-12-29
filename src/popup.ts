import { loadSettings, saveSettings, type Settings } from "./settings";

const form = document.querySelector("form")!;
const range = form.querySelector<HTMLInputElement>("[name=minPercent]")!;
const output = form.querySelector("output")!;
const status = document.querySelector<HTMLElement>("[role=status]")!;
const choices = [...form.querySelectorAll<HTMLInputElement>("[name=autoOpen]")];

function showPercent() {
  output.textContent = `${range.value}%`;
}

loadSettings().then(({ autoOpen, minPercent }) => {
  for (const choice of choices) choice.checked = choice.value === autoOpen;
  range.value = String(minPercent);
  showPercent();
  form.hidden = false;
});

range.oninput = () => {
  // Setting the amount only makes sense together with its choice.
  choices.find((choice) => choice.value === "large")!.checked = true;
  showPercent();
};
form.onchange = async () => {
  const autoOpen = choices.find((choice) => choice.checked)!.value as Settings["autoOpen"];
  try {
    await saveSettings({ autoOpen, minPercent: Number(range.value) });
    status.textContent = "Saved. Reload open pull requests to apply.";
  } catch (error) {
    status.textContent = `Could not save: ${error instanceof Error ? error.message : error}`;
  }
};
