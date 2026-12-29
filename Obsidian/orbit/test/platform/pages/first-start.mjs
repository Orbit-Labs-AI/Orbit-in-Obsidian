export async function closeFirstStart(host) {
  const isOpen = () => host.eval(() => Boolean(document.querySelector(".orbit-dialog")));
  for (let i = 0; i < 20 && !await isOpen(); i++) await new Promise(resolve => setTimeout(resolve, 100));
  if (!await isOpen()) return;
  await host.key("Escape", "Escape", 27);
  await host.waitFor(() => !document.querySelector(".orbit-dialog"), [], { timeout: 5000, label: "the first start to close" });
}
