// Browser-only API fixtures. Never send seeded test sessions to a live service.
const common = { imported: true, answer_origin: "provided", explanation_origin: "provided", source_refs: ["Biology notes · Page 4"] };
const concepts = [
  ["Which organelle produces most of the ATP in a eukaryotic cell?", ["Nucleus", "Mitochondrion", "Ribosome", "Golgi apparatus"], 1, "The inner mitochondrial membrane hosts the electron transport chain that powers ATP synthesis."],
  ["A researcher observes a cell that can still transcribe DNA, yet no longer builds proteins. Which structure would you examine first?", ["Lysosome", "Chloroplast", "Ribosome", "Cell membrane"], 2, "Ribosomes translate messenger RNA into proteins."],
  ["Which cell structure regulates what enters and leaves a cell?", ["Plasma membrane", "Cytoskeleton", "Golgi apparatus", "Nucleolus"], 0, "The plasma membrane is a selectively permeable barrier."],
  ["Where are most eukaryotic genes stored?", ["Ribosome", "Cytoplasm", "Vacuole", "Nucleus"], 3, "The nucleus contains most of the cell’s DNA."],
];
const cards = concepts.map(([question, options, index, explanation], number) => ({
  ...common, card_id: "concept-" + number, quiz_type: "multiple_choice", question, answer: options[index], correct_answer: options[index], options, explanation,
}));
export const quiz = { id: "biology", title: "Cell structure and function", type: "multiple_choice", created_at: new Date(Date.now() - 7200000).toISOString(), requested_count: cards.length, incomplete: false, items: cards };
const sets = [quiz, ...[
  ["Developmental psychology", "flashcards", [["What is a secure base?", "A trusted caregiver from whom a child can explore."], ["Who proposed attachment theory?", "John Bowlby"]]],
  ["DNA and RNA", "identification", [["What sugar is found in RNA?", "Ribose"], ["What base in RNA replaces thymine?", "Uracil"], ["Which base pairs with cytosine?", "Guanine"]]],
].map(([title, type, content], i) => ({
  id: "set-" + i, title, type, created_at: new Date(Date.now() - (i + 1) * 86400000).toISOString(), requested_count: content.length, incomplete: false,
  items: content.map(([question, answer], n) => ({ card_id: "item-" + n, question, answer })),
}))];
const progress = { total_reviews: 67, reviewed_today: 4, accuracy: 86, current_streak: 3, best_streak: 6, due_count: 4, total_cards: 9, week: [4, 2, 5, 0, 2, 3, 4].map((reviews, i) => ({ reviews, date: new Date(Date.now() - (6 - i) * 86400000).toISOString().slice(0, 10) })) };

export async function mockStudy(context, base, signed = true, theme = "classic-light") {
  const submissions = [];
  let profile = { user_id: "ui-student", nickname: "Maya", avatar_id: "cat", theme, gender: "prefer-not-to-say", companion_id: "cat", companion_name: "Miso", onboarded: true, terms_version: "2026-10-30", public_key: null, key_fingerprint: "" };
  if (signed) await context.addInitScript(value => {
    if (sessionStorage.getItem("qa-seeded")) return;
    localStorage.setItem("dawnstudy_session_v1", "session-for-intercepted-api-only");
    localStorage.setItem("dawnstudy_theme_v1", value);
    sessionStorage.setItem("qa-seeded", "1");
  }, theme);
  await context.route("**/*", async route => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname;
    if (url.origin === new URL(base).origin && !path.startsWith("/api/")) return route.continue();
    if (!path.startsWith("/api/")) return route.abort();
    const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "*" };
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    let data;
    if (path === "/api/auth/me") data = { id: profile.user_id, username: "maya", email: "maya@example.invalid", display_name: "Maya" };
    else if (path === "/api/community/bootstrap") data = { profile, friends: [], incoming: [], outgoing: [], blocked: [], invitations: [], terms_version: "2026-10-30" };
    else if (path === "/api/community/profile" && request.method() === "PUT") data = profile = { ...profile, ...request.postDataJSON() };
    else if (path === "/api/models") data = { models: [] };
    else if (path === "/api/health") data = { status: "ok" };
    else if (path === "/api/study-sets") data = sets;
    else if (path === "/api/study-shares") data = [];
    else if (path === "/api/generation-jobs" && request.method() === "POST") {
      const form = await new Response(request.postDataBuffer(), { headers: { "Content-Type": request.headers()["content-type"] } }).formData();
      submissions.push(form);
      data = { job_id: form.get("client_request_id"), status: "complete", stage: "complete", requested: cards.length, completed: cards.length, result: quiz };
      return route.fulfill({ status: 202, headers, contentType: "application/json", body: JSON.stringify(data) });
    }
    else if (path === "/api/generation-jobs") data = { job: null };
    else if (path === "/api/progress") data = progress;
    else if (path.startsWith("/api/shared/")) data = quiz;
    else if (path === "/api/reviews/due") data = { items: cards.map(card => ({ study_set_id: quiz.id, study_set_title: quiz.title, type: quiz.type, card, intervals: { again: "1 min", hard: "1 day", good: "3 days", easy: "5 days" } })) };
    else if (path === "/api/reviews") data = { next_review_in: "3 days" };
    else data = {};
    return route.fulfill({ status: 200, headers, contentType: "application/json", body: JSON.stringify(data) });
  });
  return { submissions };
}
