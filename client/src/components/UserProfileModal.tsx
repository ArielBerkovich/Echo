import HonorsNameMarker from "./HonorsNameMarker.js";
import Avatar from "./Avatar.js";
import Modal from "./Modal.js";
import { StarIcon, ContactRoundIcon, ChevronRightIcon, CakeSliceIcon, BriefcaseBusinessIcon, AwardIcon } from "lucide-react";
import { useI18n } from "../lib/i18n.js";
import { useEffect, useState } from "react";
import { api } from "../api.js";
import BirthdayStatus from "./BirthdayStatus.js";
import { ageOnLocalDate } from "../lib/isBirthdayToday.js";

const RIBBON_COLORS = [
  ["Gold", "#b78b43"], ["Burgundy", "#974858"], ["Navy", "#345b91"],
  ["Teal", "#287f76"], ["Violet", "#795a97"],
];

const METAL_COLORS = [
  ["Gold", "#d4a760"], ["Silver", "#aebbc9"], ["Bronze", "#ad744b"],
  ["Rose gold", "#d29586"], ["Gunmetal", "#5b6776"],
];

function MedalColorPicker({ label, colors, value, onChange }) {
  return (
    <fieldset className="honors-swatches">
      <legend>{label}</legend>
      {colors.map(([name, color]) => (
        <button key={color} type="button" aria-label={name} aria-pressed={value === color} onClick={() => onChange(color)}>
          <span style={{ backgroundColor: color }} />
        </button>
      ))}
      <label className="honors-custom-color">
        <input type="color" value={value} aria-label={`Custom ${label.toLowerCase()}`} onChange={(event) => onChange(event.target.value)} />
        Custom
      </label>
    </fieldset>
  );
}

const DEFAULT_MEDAL_STRUCTURE = "round";
const MEDAL_STRUCTURES = [["round", "Classic round"], ["oval", "Oval"], ["shield", "Shield"], ["star", "Star"], ["rosette", "Rosette"], ["compass", "Compass"], ["hexagon", "Hexagon"], ["diamond", "Diamond"], ["octagon", "Octagon"], ["sunburst", "Sunburst"], ["triangle", "Triangle"], ["square", "Square"], ["plaque", "Plaque"]];
function medalPreviewSvg(template, color, metalColor, artwork, imageData, emblemSize) {
  return (imageData ? template?.photo : template?.emblem)
    ?.replaceAll("__COLOR__", color)
    .replaceAll("__METAL__", metalColor)
    .replace("__SIZE__", String(emblemSize / 100))
    .replace("__EMBLEM__", () => artwork || "")
    .replace("__PHOTO__", () => imageData) || "";
}

const PROFILE_ITEMS_PER_PAGE = 4;

function ProfilePager({ label, page, pages, onChange }) {
  if (pages < 2) return null;
  return (
    <div className="profile-pager" role="group" aria-label={label}>
      <button type="button" aria-label={`Previous ${label} page`} disabled={page === 0} onClick={() => onChange(page - 1)}>
        <ChevronRightIcon className="profile-pager-prev" size={16} aria-hidden="true" />
      </button>
      <span role="status">{page + 1} / {pages}</span>
      <button type="button" aria-label={`Next ${label} page`} disabled={page + 1 >= pages} onClick={() => onChange(page + 1)}>
        <ChevronRightIcon size={16} aria-hidden="true" />
      </button>
    </div>
  );
}

// A small profile card shown when you click someone's name, avatar, or @mention.
// Offers a quick "Message" action that opens a DM with them.
export default function UserProfileModal({ user, currentUserId, currentUserIsAdmin, online, isStarred, onToggleStarred, onMessage, onOpenGroup, onClose }) {
  const { t, language } = useI18n();
  const [profileStats, setProfileStats] = useState<{ id: string; age: number | null; organizationTenureYears: number | null } | null>(null);
  const [groups, setGroups] = useState([]);
  const [groupPage, setGroupPage] = useState(0);
  const [medalPage, setMedalPage] = useState(0);
  const [groupsLoaded, setGroupsLoaded] = useState(false);
  const [honors, setHonors] = useState([]);
  const [honorsCollection, setHonorsCollection] = useState([]);
  const [honorsCanAward, setHonorsCanAward] = useState(false);
  const [selectedAward, setSelectedAward] = useState(null);
  const [awardOpen, setAwardOpen] = useState(false);
  const [medalId, setMedalId] = useState("");
  const [recognitionMessage, setRecognitionMessage] = useState("");
  const [awardError, setAwardError] = useState("");
  const [awardBusy, setAwardBusy] = useState(false);
  const [createMedalOpen, setCreateMedalOpen] = useState(false);
  const [customMedalName, setCustomMedalName] = useState("");
  const [customMedalDescription, setCustomMedalDescription] = useState("");
  const [emblemSize, setEmblemSize] = useState(100);
  const [medalImageLoading, setMedalImageLoading] = useState(false);
  const [customMedalImage, setCustomMedalImage] = useState("");
  const [emblems, setEmblems] = useState({});
  const [medalPreviews, setMedalPreviews] = useState({});
  const [medalStructure, setMedalStructure] = useState(DEFAULT_MEDAL_STRUCTURE);
  const [medalEmblem, setMedalEmblem] = useState("outline-compass-rose");
  const [ribbonColor, setRibbonColor] = useState("#b78b43");
  const [metalColor, setMetalColor] = useState("#d4a760");
  useEffect(() => {
    let cancelled = false;
    setGroups([]);
    setGroupPage(0);
    setMedalPage(0);
    setGroupsLoaded(false);
    api.listGroups().then(({ groups: items = [] }) => {
      if (!cancelled) setGroups(items.filter((group) => group.members?.some((member) => String(member.id) === String(user?.id))));
    }).catch(() => {}).finally(() => { if (!cancelled) setGroupsLoaded(true); });
    return () => { cancelled = true; };
  }, [user?.id]);
  const userId = user?.id;
  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    Promise.all([api.getHonorsAwards(userId), api.getHonors()]).then(([{ awards = [] }, { medals = [], canAward = false, emblems = {}, medalPreviews = {} }]) => {
      if (!cancelled) { setHonors(awards); setHonorsCollection(medals); setHonorsCanAward(canAward); setEmblems(emblems); setMedalPreviews(medalPreviews); }
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [userId]);
  useEffect(() => {
    function hideAward(event) {
      setHonors((items) => items.filter((award) => award._id !== event.detail?.awardId));
      setSelectedAward((award) => award?._id === event.detail?.awardId ? null : award);
    }
    window.addEventListener("echo:honors-revoked", hideAward);
    return () => window.removeEventListener("echo:honors-revoked", hideAward);
  }, []);
  async function submitAward() {
    setAwardBusy(true); setAwardError("");
    try {
      const { award } = await api.awardHonorsMedal(userId, { medalId, recognitionMessage });
      setHonors((items) => [award, ...items.filter((item) => item._id !== award._id)]);
      setMedalPage(0);
      setAwardOpen(false);
      setRecognitionMessage("");
    } catch (error) { setAwardError(error.message || "Could not award medal"); }
    finally { setAwardBusy(false); }
  }
  function returnToAward() {
    setAwardError("");
    setCreateMedalOpen(false);
    setAwardOpen(true);
  }

  async function createCustomMedal() {
    setAwardBusy(true); setAwardError("");
    try {
      const { medal } = await api.createHonorsMedal({ name: customMedalName, description: customMedalDescription, structure: medalStructure, emblem: medalEmblem, emblemSize, color: ribbonColor, metalColor, imageData: customMedalImage || undefined });
      setHonorsCollection((items) => [...items, medal]); setMedalId(medal._id); setCreateMedalOpen(false);
      setCustomMedalName(""); setCustomMedalDescription(""); setCustomMedalImage("");
      setMedalStructure(DEFAULT_MEDAL_STRUCTURE);
      setEmblemSize(100);
      setAwardOpen(true);
    } catch (error) { setAwardError(error.message || "Could not create medal"); }
    finally { setAwardBusy(false); }
  }
  async function selectCustomMedalImage(file, input) {
    setAwardError("");
    if (!file) return;
    setMedalImageLoading(true);
    try {
      const bitmap = await createImageBitmap(file);
      try {
        const canvas = document.createElement("canvas");
        const side = Math.min(bitmap.width, bitmap.height);
        const context = canvas.getContext("2d");
        if (!context) throw new Error("Image processing is unavailable.");
        // Crop to the same square the circular medal inset displays.
        for (const size of [256, 192, 128, 96, 64]) {
          canvas.width = canvas.height = Math.min(size, side);
          context.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, canvas.width, canvas.height);
          const image = canvas.toDataURL("image/webp", 0.85);
          if (image.length <= 30000) {
            setCustomMedalImage(image);
            return;
          }
        }
        throw new Error("The image could not be prepared.");
      } finally {
        bitmap.close();
      }
    } catch {
      setAwardError("Could not open this image. Choose a different image file.");
    } finally {
      input.value = "";
      setMedalImageLoading(false);
    }
  }
  async function revokeAward(award) {
    if (!window.confirm("Revoke this medal?")) return;
    try { await api.revokeHonorsAward(award._id); setHonors((items) => items.filter((item) => item._id !== award._id)); setSelectedAward(null); }
    catch (error) { setAwardError(error.message || "Could not revoke medal"); }
  }
  useEffect(() => {
    if (!userId || user.directoryOnly || (user.age !== undefined && user.organizationTenureYears !== undefined)) return;
    let cancelled = false;
    api.getUser(userId).then(({ user: profile }) => {
      if (!cancelled) setProfileStats({ id: userId, age: profile.age, organizationTenureYears: profile.organizationTenureYears });
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [userId, user?.directoryOnly, user?.age, user?.organizationTenureYears]);
  if (!user) return null;
  const age = user.birthday && user.birthYear != null
    ? ageOnLocalDate(user.birthday, user.birthYear)
    : user.age !== undefined ? user.age : profileStats?.id === userId ? profileStats.age : null;
  const organizationTenureYears = user.organizationTenureYears !== undefined
    ? user.organizationTenureYears
    : profileStats?.id === userId ? profileStats.organizationTenureYears : null;
  const birthday = user.birthday && user.birthYear != null
    ? new Intl.DateTimeFormat(language, { month: "long", day: "numeric", timeZone: "UTC" })
      .format(new Date(`${user.birthYear}-${user.birthday}T00:00:00Z`))
    : null;
  const isSelf = user.id === currentUserId;
  const isDirectoryOnly = user.directoryOnly === true;
  const medalPages = Math.ceil(honors.length / PROFILE_ITEMS_PER_PAGE);
  const groupPages = Math.ceil(groups.length / PROFILE_ITEMS_PER_PAGE);
  const currentMedalPage = Math.min(medalPage, Math.max(0, medalPages - 1));
  const currentGroupPage = Math.min(groupPage, Math.max(0, groupPages - 1));
  const visibleMedals = honors.slice(currentMedalPage * PROFILE_ITEMS_PER_PAGE, (currentMedalPage + 1) * PROFILE_ITEMS_PER_PAGE);
  const visibleGroups = groups.slice(currentGroupPage * PROFILE_ITEMS_PER_PAGE, (currentGroupPage + 1) * PROFILE_ITEMS_PER_PAGE);


  return (
    <Modal
      title={`${user.displayName}'s profile`}
      className="profile-modal"
      backdropClassName="user-profile-backdrop"
      closeClassName="profile-close"
      closeTestId="profile-close"
      showHeader={false}
      testId="profile-modal"
      onClose={onClose}
    >
      <div className="profile-head">
        <Avatar name={user.displayName} src={user.avatarUrl} size={60} />
        <div className="profile-identity">
        <div className="profile-name-row">
          <div className="profile-name" dir="auto">{user.displayName}</div>
          <BirthdayStatus birthday={user.birthday} />
              <HonorsNameMarker userId={user.id} />
        </div>
        <div className="profile-handle">@{user.username}</div>
        {isDirectoryOnly ? <div className="profile-directory-source">{t("managedInRhssO")}</div> : !(["azure", "system"].includes(user.username)) && (
          <div className={`profile-presence ${online ? "online" : ""}`} data-testid="profile-presence">
            <span className="profile-dot" />
            {online ? t("online") : t("offline")}
          </div>
        )}
        </div>
      </div>
      {(birthday || organizationTenureYears != null) && <dl className="profile-facts" data-testid="profile-facts">
        {birthday && <div className="profile-fact">
          <span className="profile-fact-icon"><CakeSliceIcon size={18} aria-hidden="true" /></span>
          <div className="profile-fact-copy">
            <dt>{t("profileBirthdayLabel")}</dt>
            <dd>{birthday}</dd>
            {age != null && <span className="profile-fact-meta">{t("profileAge").replace("{age}", new Intl.NumberFormat(language).format(age))}</span>}
          </div>
        </div>}
        {organizationTenureYears != null && <div className="profile-fact">
          <span className="profile-fact-icon"><BriefcaseBusinessIcon size={18} aria-hidden="true" /></span>
          <div className="profile-fact-copy">
            <dt>{t("profileOrganizationTenureLabel")}</dt>
            <dd>{t(organizationTenureYears === 1 ? "profileOrganizationTenureValueSingle" : "profileOrganizationTenureValue").replace("{years}", new Intl.NumberFormat(language).format(organizationTenureYears))}</dd>
          </div>
        </div>}
      </dl>}
      {honors.length > 0 && <section className="honors-wall" aria-labelledby="honors-wall-title">
        <header className="profile-section-heading">
          <h3 id="honors-wall-title"><AwardIcon size={16} aria-hidden="true" /> Wall of Fame</h3>
          <ProfilePager label="medals" page={currentMedalPage} pages={medalPages} onChange={setMedalPage} />
        </header>
        <div className="honors-medal-list">{visibleMedals.map((award) => <button type="button" className="honors-medal" key={award._id} onClick={() => setSelectedAward(award)} aria-label={`View ${award.medal?.name || "honor medal"}`}>
          <img src={`data:image/svg+xml,${encodeURIComponent(award.medal?.artwork || "")}`} alt="" /><span>{award.medal?.name}</span>
        </button>)}</div>
      </section>}
      {honorsCanAward && !isSelf && !isDirectoryOnly && <button type="button" className="btn-secondary honors-award-open" onClick={() => { setAwardOpen(true); setMedalId(""); }}><AwardIcon size={16} /> Award Medal</button>}
      <section className="profile-groups" aria-labelledby="profile-groups-title">
        <header className="profile-section-heading">
          <h3 id="profile-groups-title">{t("groupsTitle")}</h3>
          <ProfilePager label="groups" page={currentGroupPage} pages={groupPages} onChange={setGroupPage} />
        </header>
        {!groupsLoaded ? <div className="profile-groups-status" role="status">{t("loadingGroups")}</div> : groups.length ? (
          <div className="profile-groups-list">
            {visibleGroups.map((group) => <button type="button" className="profile-group-link" key={group.id} onClick={() => onOpenGroup?.(group)}>
              <span className="profile-group-icon"><ContactRoundIcon size={17} aria-hidden="true" /></span>
              <span className="profile-group-name">{group.name}</span>
              <ChevronRightIcon className="profile-group-arrow" size={16} aria-hidden="true" />
            </button>)}
          </div>
        ) : <div className="profile-groups-status">{t("noGroupsForUser")}</div>}
      </section>
      {!isSelf && !isDirectoryOnly && (
        <div className="profile-actions">
          <button
            type="button"
            className={`profile-starred ${isStarred ? "active" : ""}`}
            data-testid="profile-starred"
            onClick={onToggleStarred}
            aria-label={isStarred ? t("removeFromStarred") : t("markAsStarred")}
            title={isStarred ? t("removeFromStarred") : t("markAsStarred")}
          >
            <StarIcon className="profile-star-icon" size={23} strokeWidth={1.8} fill={isStarred ? "currentColor" : "none"} />
          </button>
          <button type="button" className="btn-primary profile-message" data-testid="profile-message" onClick={() => onMessage(user)}>
            {t("message")}
          </button>
        </div>
      )}
      {selectedAward && <Modal
        title={selectedAward.medal?.name || "Medal details"}
        className="honors-dialog"
        backdropClassName="honors-designer-overlay"
        closeClassName="honors-dialog-close"
        showHeader={false}
        onClose={() => setSelectedAward(null)}
      >
        <img className="honors-detail-art" src={`data:image/svg+xml,${encodeURIComponent(selectedAward.medal?.artwork || "")}`} alt="" />
        <h2>{selectedAward.medal?.name}</h2><p>{selectedAward.medal?.description}</p>
        {selectedAward.recognitionMessage && <blockquote>{selectedAward.recognitionMessage}</blockquote>}
        <div className="honors-detail-meta">Awarded by {selectedAward.awardedBy?.displayName} · {new Intl.DateTimeFormat(language, { dateStyle: "long" }).format(new Date(selectedAward.awardedAt))}</div>
        {(currentUserIsAdmin || honorsCanAward) && <button type="button" className="btn-secondary honors-revoke" onClick={() => revokeAward(selectedAward)}>Revoke medal</button>}
      </Modal>}
      {awardOpen && <Modal
        title="Award a medal"
        className="honors-award-dialog honors-award-gallery-dialog"
        backdropClassName="honors-designer-overlay"
        closeDisabled={awardBusy}
        onClose={() => setAwardOpen(false)}
      >
        <div className="honors-catalog-layout">
        <fieldset className="honors-award-gallery">
          <legend>Choose a medal</legend>
          {honorsCollection.length ? <div className="honors-award-grid">
            {honorsCollection.map((medal) => <label className="honors-award-choice" key={medal._id}>
              <input type="radio" name="honors-medal" value={medal._id} checked={medalId === medal._id} onChange={() => setMedalId(medal._id)} />
              <span className="honors-choice-check" aria-hidden="true">✓</span>
              <img loading="lazy" src={`data:image/svg+xml,${encodeURIComponent(medal.artwork)}`} alt="" />
              <span dir="auto">{medal.name}</span>
            </label>)}
          </div> : <p>Create a custom medal to start your collection.</p>}
        </fieldset>
        <div className="honors-catalog-actions">
        <button type="button" className="honors-create-toggle" onClick={() => { setAwardOpen(false); setCreateMedalOpen(true); setAwardError(""); }}>＋ Create a custom medal</button>
        <label>Personal message (optional)<textarea placeholder="Write a personal recognition message…" value={recognitionMessage} onChange={(event) => setRecognitionMessage(event.target.value)} maxLength={1500} /></label>
        {medalId && <div className="honors-preview"><img src={`data:image/svg+xml,${encodeURIComponent(honorsCollection.find((medal) => medal._id === medalId)?.artwork || "")}`} alt="" /><div><strong>Preview</strong><p>{honorsCollection.find((medal) => medal._id === medalId)?.name}</p>{recognitionMessage.trim() && <span dir="auto">{recognitionMessage}</span>}</div></div>}
        {awardError && <p className="error">{awardError}</p>}<button type="button" className="btn-primary" disabled={awardBusy || !medalId} onClick={submitAward}>{awardBusy ? "Awarding…" : "Confirm and award"}</button>
        </div>
        </div>
      </Modal>}
      {createMedalOpen && <Modal
        title="Create a medal"
        className="honors-design-dialog"
        backdropClassName="honors-designer-overlay"
        closeDisabled={awardBusy || medalImageLoading}
        onClose={returnToAward}
      >
        <form onSubmit={(event) => { event.preventDefault(); if (!awardBusy && !medalImageLoading) void createCustomMedal(); }}>
        <div className="honors-design-layout">
          <div className="honors-design-fields">
            <label>Medal name<input value={customMedalName} onChange={(event) => setCustomMedalName(event.target.value)} required maxLength={80} placeholder="e.g. Medal of Service" /></label>
            <label>What it recognizes (optional)<textarea value={customMedalDescription} onChange={(event) => setCustomMedalDescription(event.target.value)} maxLength={300} placeholder="Describe the contribution this medal honors" /></label>
            <label>Shape<select required value={medalStructure} onChange={(event) => setMedalStructure(event.target.value)}>
              {MEDAL_STRUCTURES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select></label>
            <label className="honors-size-slider">
              <span>Emblem size <output>{emblemSize}%</output></span>
              <input type="range" min={75} max={200} step={5} value={emblemSize} onChange={(event) => setEmblemSize(event.currentTarget.valueAsNumber)} />
            </label>
            <MedalColorPicker label="Ribbon color" colors={RIBBON_COLORS} value={ribbonColor} onChange={setRibbonColor} />
            <MedalColorPicker label="Medal metal color" colors={METAL_COLORS} value={metalColor} onChange={setMetalColor} />
            <details className="honors-more-design"><summary>Add an image</summary>
              <label>Image inside the medal <input type="file" accept="image/*" disabled={medalImageLoading} onChange={(event) => void selectCustomMedalImage(event.currentTarget.files?.[0], event.currentTarget)} /></label>
              {customMedalImage && <div className="honors-image-preview"><img src={customMedalImage} alt="Selected image preview" /><span>Shown in the medal center</span><button type="button" onClick={() => setCustomMedalImage("")}>Remove</button></div>}
            </details>
          </div>
          <div className="honors-design-preview-column">
          <aside className="honors-designer-preview"><span className="honors-designer-preview-label">LIVE PREVIEW</span><img src={`data:image/svg+xml,${encodeURIComponent(medalPreviewSvg(medalPreviews[medalStructure], ribbonColor, metalColor, emblems[medalEmblem], customMedalImage, emblemSize))}`} alt="Live preview of the custom medal" /><strong>{customMedalName || "Your medal name"}</strong>{customMedalDescription.trim() && <p dir="auto">{customMedalDescription}</p>}</aside>
            <fieldset className="honors-emblem-picker">
              <legend>Emblem</legend>
              <div className="honors-illustrations">
              {Object.entries(emblems).map(([id, artwork]) => (
                <button key={id} type="button"
                  aria-pressed={!customMedalImage && medalEmblem === id}
                  onClick={() => { setMedalEmblem(id); setCustomMedalImage(""); }}>
                  <img loading="lazy" alt="" src={`data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">${artwork}</svg>`)}`} />
                  <span>{id.slice("outline-".length).replaceAll("-", " ")}</span>
                </button>
              ))}
              </div>
            </fieldset>
          </div>
        </div>
        {awardError && <p className="error" role="alert">{awardError}</p>}
        <div className="honors-design-actions"><button type="button" className="btn-secondary" disabled={awardBusy || medalImageLoading} onClick={returnToAward}>Back to award</button><button type="submit" className="btn-primary" disabled={awardBusy || medalImageLoading || !customMedalName.trim()}>{awardBusy ? "Creating…" : "Save medal"}</button></div>
        </form>
      </Modal>}
    </Modal>
  );
}
