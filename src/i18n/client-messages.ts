/** The messages that code in the browser asks for. The rest stays on the server. A test holds the list against the code. */
export const CLIENT_MESSAGES = [
  "language",
  "runs",
  "firms",
  "competitors.swap",
  "site",
  "toast",
  "theme",
  "common",
  "filters",
  "error",
  "shell",
  "date",
  "chart",
  "select",
  "account",
  "field",
  "player",
  "signIn",
  "passwordReset.send", "passwordReset.sending", "passwordReset.sent", "passwordReset.toSignIn", "passwordReset.newPassword", "passwordReset.repeat", "passwordReset.save", "passwordReset.saving",
  "newPassword",
  "invite.submit", "invite.submitting", "invite.passwordHelp",
  "nav",
  "settings",
  "team.invite.submit", "team.invite.created", "team.invite.shownOnce", "team.invite.submitMail", "team.invite.mailed", "team.invite.mailFailed", "team.members", "team.temporaryPassword", "team.reactivate", "team.invites", "team.ownPassword", "team.roles", "team.role", "team.roleHelp", "team.changeRole", "team.deactivate",
  "connection",
  "mailServer",
  "instance.failed",
  "errors",
  "links.form", "links.states", "links.drops",
  "articles",
  "replaceable",
  "flow",
  "tools",
  "modelCheck.model", "modelCheck.start", "modelCheck.why", "modelCheck.question", "modelCheck.confirm",
  "setup",
  "addSite.title", "addSite.address", "addSite.addressHelp", "addSite.button", "addSite.recognise", "addSite.recogniseAgain",
  "profile",
  "register.list.correct", "register.list.unchanged", "register.list.corrected", "register.confirm", "register.confirmFor", "register.close", "register.closeFor", "register.confirmedToast", "register.closedToast", "register.types", "register.addButton", "register.added", "register.form",
  "owner.list", "owner.copy",
  "questions",
  "analysis.read", "analysis.readAgain", "analysis.readQuestion", "analysis.readBody", "analysis.readStarted", "analysis.choices", "analysis.agree", "analysis.agreeWith", "analysis.change", "analysis.changeOf", "analysis.takeBack", "analysis.takeBackOf", "analysis.decided", "analysis.isUs", "analysis.isUsIn", "analysis.isNotUs", "analysis.isNotUsIn", "analysis.untyped", "analysis.typeOf", "analysis.types", "analysis.lookalikes", "analysis.lookalikeKind", "analysis.lookalikeKinds", "analysis.lookalikeValue", "analysis.lookalikeHelp", "analysis.lookalikeAdd", "analysis.lookalikeAdded", "analysis.lookalikeDrop", "analysis.lookalikeDropOf", "analysis.lookalikeDropped", "analysis.zero.read", "analysis.zero.body",
  "audit.home", "audit.card.points", "audit.card.change", "audit.card.changeOf", "audit.card.takeBack", "audit.card.takeBackOf", "audit.card.saving", "audit.card.saved", "audit.criteria",
  "tasks.actions", "tasks.checked.button", "tasks.checked.checking", "tasks.decide.yes", "tasks.decide.on", "tasks.decide.saved", "tasks.decide.reference",
  "figure.open",
  "auditZero",
  "costs.newLimit", "costs.raiseTo", "costs.raise", "costs.raised", "costs.repeat.label", "costs.repeat.off", "costs.repeat.on", "costs.repeat.question", "costs.repeat.yes", "costs.repeat.saidOn", "costs.repeat.saidOff", "costs.repeat.rivals.button", "costs.repeat.rivals.saidOn", "costs.threshold",
  "changes.note", "changes.planned", "changes.notPlanned", "changes.markedPlanned", "changes.markedNotPlanned",
  "report.pdf",
  "google.looking", "google.working", "google.disconnect", "google.disconnectTitle", "google.disconnectBody", "google.checked", "google.opening", "google.skip", "google.property", "google.choose", "google.chooseFirst", "google.typeNumber", "google.otherAddress", "google.number", "google.numberHelp", "google.connect", "google.connectedToast", "google.kept",
  "bing.key", "bing.keyHelp", "bing.check", "bing.checking", "bing.connect", "bing.connectedToast", "bing.pasteFirst", "bing.chooseFirst", "bing.notChecked", "bing.otherAddress", "bing.which", "bing.choose", "bing.disconnect", "bing.disconnectTitle", "bing.disconnectBody", "bing.disconnected", "bing.titles.field", "bing.titles.compare", "bing.titles.kept",
  "copilot",
  "submissions.indexnow.alone", "submissions.indexnow.notFound", "submissions.do", "submissions.done",
  "traffic.test.checked", "traffic.enquiries.month", "traffic.enquiries.number", "traffic.enquiries.help", "traffic.enquiries.save", "traffic.enquiries.saved",
  "botLogs.upload", "botLogs.live", "botLogs.test.title", "botLogs.test.ask", "botLogs.test.askNow", "botLogs.test.question", "botLogs.test.prompt", "botLogs.test.start",
  "ownerLink.panel.title", "ownerLink.panel.make", "ownerLink.panel.once", "ownerLink.panel.another", "ownerLink.panel.anotherTitle", "ownerLink.panel.anotherBody", "ownerLink.panel.revoke", "ownerLink.panel.revokeTitle", "ownerLink.panel.revokeBody", "ownerLink.panel.revoked",
  "panels",
  "positions.propose", "positions.proposing", "positions.stop", "positions.stopAsk", "positions.stopBody", "positions.stopYes", "positions.groups", "positions.groupsAbout", "positions.moveTo", "positions.choose.none", "positions.choose.noneHere", "positions.choose.count", "positions.choose.yes", "positions.choose.done", "positions.choose.donePaused", "positions.add", "positions.topic", "positions.readings.label",
  "newTopics.choose", "newTopics.chosen", "newTopics.follow", "newTopics.followed", "newTopics.restore", "newTopics.restored", "newTopics.skip", "newTopics.skippedNow", "newTopics.why", "newTopics.reasons", "newTopics.moved", "newTopics.typed.label", "newTopics.typed.check",
  "rate",
  "guides.step", "guides.back", "guides.next", "guides.check", "guides.message",
  "rounds.result.start", "rounds.result.starting", "rounds.result.started",
];

type Tree = { [key: string]: string | Tree };
export function clientMessages(all: Tree): Tree {
  const picked: Tree = {};
  for (const path of CLIENT_MESSAGES) {
    const keys = path.split(".");
    const last = keys.pop()!;
    let [from, to] = [all, picked];
    for (const key of keys) [from, to] = [from[key] as Tree, (to[key] ??= {}) as Tree];
    to[last] = from[last];
  }
  return picked;
}
