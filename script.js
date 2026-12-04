"use strict";

const GEOCODING_URL = "https://geocoding-api.open-meteo.com/v1/search";
const FORECAST_URL = "https://api.open-meteo.com/v1/forecast";
const CURRENT_FIELDS = "temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code,is_day";
const DAILY_FIELDS = "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max";

const CACHE_MAX_AGE_MS = 30 * 60 * 1000;
const CACHE_PREFIX = "weather-cache:";
const RECENT_KEY = "recent-cities";
const UNIT_KEY = "temperature-unit";
const MAX_RECENT = 5;

const WEATHER_GROUPS = [
  { codes: [0], text: "صاف", icon: "☀️" },
  { codes: [1, 2], text: "کمی ابری", icon: "🌤️" },
  { codes: [3], text: "ابری", icon: "☁️" },
  { codes: [45, 48], text: "مه", icon: "🌫️" },
  { codes: [51, 53, 55, 56, 57], text: "نم‌نم باران", icon: "🌦️" },
  { codes: [61, 63, 65, 66, 67], text: "باران", icon: "🌧️" },
  { codes: [71, 73, 75, 77], text: "برف", icon: "❄️" },
  { codes: [80, 81, 82], text: "رگبار باران", icon: "☔" },
  { codes: [85, 86], text: "رگبار برف", icon: "🌨️" },
  { codes: [95, 96, 99], text: "رعد و برق", icon: "⛈️" }
];
const UNKNOWN_WEATHER = { text: "نامشخص", icon: "❓" };

const formatterInteger = new Intl.NumberFormat("fa-IR", { maximumFractionDigits: 0, signDisplay: "negative" });
const formatterDecimal = new Intl.NumberFormat("fa-IR", { maximumFractionDigits: 1, signDisplay: "negative" });

const state = {
  unit: "C",
  loading: false,
  choices: [],
  recent: [],
  place: null,
  forecast: null
};

const elements = {
  form: document.getElementById("search-form"),
  input: document.getElementById("city-input"),
  searchButton: document.getElementById("search-button"),
  unitButton: document.getElementById("unit-button"),
  message: document.getElementById("message"),
  recentSection: document.getElementById("recent-section"),
  recentList: document.getElementById("recent-list"),
  choicesSection: document.getElementById("choices-section"),
  choicesList: document.getElementById("choices-list"),
  weatherSection: document.getElementById("weather-section"),
  dataNote: document.getElementById("data-note"),
  currentCard: document.getElementById("current-card"),
  currentPlace: document.getElementById("current-place"),
  currentIcon: document.getElementById("current-icon"),
  currentTemp: document.getElementById("current-temp"),
  currentDescription: document.getElementById("current-description"),
  currentApparent: document.getElementById("current-apparent"),
  currentHumidity: document.getElementById("current-humidity"),
  currentWind: document.getElementById("current-wind"),
  forecastList: document.getElementById("forecast-list")
};

// یک عنصر با کلاس و متن می‌سازد
function createElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) {
    element.className = className;
  }
  if (text !== undefined) {
    element.textContent = text;
  }
  return element;
}

// از روی کد وضعیت هوا، توضیح و نماد را از جدول پیدا می‌کند
function getWeatherInfo(code) {
  for (const group of WEATHER_GROUPS) {
    if (group.codes.includes(code)) {
      return group;
    }
  }
  return UNKNOWN_WEATHER;
}

// عدد را با رقم‌های فارسی می‌نویسد؛ اگر عدد نبود خط تیره برمی‌گرداند
function formatNumber(value, decimals) {
  if (!Number.isFinite(value)) {
    return "—";
  }
  return decimals ? formatterDecimal.format(value) : formatterInteger.format(value);
}

// دمای سلسیوس را به یکایی که کاربر انتخاب کرده تبدیل می‌کند
function convertTemperature(celsius) {
  return state.unit === "F" ? (celsius * 9) / 5 + 32 : celsius;
}

// دما را همراه یکا می‌نویسد، مثل ۶٫۱°C
function formatTemperature(celsius, decimals) {
  if (!Number.isFinite(celsius)) {
    return "—";
  }
  return formatNumber(convertTemperature(celsius), decimals) + "°" + state.unit;
}

// درصد را با رقم‌های فارسی می‌نویسد
function formatPercent(value) {
  if (!Number.isFinite(value)) {
    return "—";
  }
  return formatNumber(value, 0) + "٪";
}

// نام فارسی روز هفته را از تاریخ درمی‌آورد
function formatWeekday(dateString) {
  // منطقه‌ی زمانی UTC لازم است تا روز یکی عقب یا جلو نیفتد
  return new Date(dateString).toLocaleDateString("fa-IR", { weekday: "long", timeZone: "UTC" });
}

// مدت زمان گذشته را به شکل «۵ دقیقه پیش» برمی‌گرداند
function formatAge(milliseconds) {
  const minutes = Math.max(0, Math.floor(milliseconds / 60000));
  if (minutes < 1) {
    return "کمتر از یک دقیقه پیش";
  }
  if (minutes < 60) {
    return formatNumber(minutes, 0) + " دقیقه پیش";
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return formatNumber(hours, 0) + " ساعت پیش";
  }
  return formatNumber(Math.floor(hours / 24), 0) + " روز پیش";
}

// عنوان کارت اصلی را به شکل «شهر، کشور» می‌سازد
function formatPlaceTitle(place) {
  return [place.name, place.country].filter(Boolean).join("، ");
}

// استان و کشور را کنار هم می‌نویسد تا شهرهای هم‌نام از هم جدا شوند
function formatPlaceDetail(place) {
  return [place.admin1, place.country].filter(Boolean).join("، ");
}

// مقدار ذخیره‌شده را از localStorage می‌خواند؛ اگر نبود یا خراب بود مقدار پیش‌فرض را برمی‌گرداند
function readStorage(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : JSON.parse(raw);
  } catch (error) {
    return fallback;
  }
}

// مقدار را در localStorage می‌نویسد؛ اگر نشد، برنامه به کارش ادامه می‌دهد
function writeStorage(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (error) {
    return;
  }
}

// کلید حافظه‌ی موقت را از مختصات شهر می‌سازد، نه از متنی که کاربر تایپ کرده
function cacheKey(place) {
  return CACHE_PREFIX + place.latitude + "," + place.longitude;
}

// چک می‌کند پاسخ رابط دوم همه‌ی بخش‌هایی را که لازم داریم داشته باشد
function isValidForecast(data) {
  if (!data || !data.current || !data.daily) {
    return false;
  }
  const daily = data.daily;
  return (
    Array.isArray(daily.time) &&
    Array.isArray(daily.weather_code) &&
    Array.isArray(daily.temperature_2m_max) &&
    Array.isArray(daily.temperature_2m_min) &&
    Array.isArray(daily.precipitation_probability_max)
  );
}

// داده‌ی ذخیره‌شده‌ی یک شهر را برمی‌گرداند؛ اگر نبود یا خراب بود null
function readCache(place) {
  const entry = readStorage(cacheKey(place), null);
  if (!entry || typeof entry.time !== "number" || !isValidForecast(entry.data)) {
    return null;
  }
  return entry;
}

// پاسخ رابط دوم را همراه با زمان دریافتش ذخیره می‌کند
function writeCache(place, data) {
  writeStorage(cacheKey(place), { time: Date.now(), data: data });
}

// یکای دمایی را که کاربر قبلاً انتخاب کرده می‌خواند؛ پیش‌فرض سلسیوس است
function loadUnit() {
  return readStorage(UNIT_KEY, "C") === "F" ? "F" : "C";
}

// نتیجه‌ی رابط اول را به شیء ساده‌ای با همان فیلدهایی که لازم داریم تبدیل می‌کند
function normalizePlace(raw) {
  if (!raw || !Number.isFinite(raw.latitude) || !Number.isFinite(raw.longitude) || !raw.name) {
    return null;
  }
  return {
    name: raw.name,
    admin1: raw.admin1 || "",
    country: raw.country || "",
    latitude: raw.latitude,
    longitude: raw.longitude
  };
}

// فهرست آخرین شهرها را از localStorage می‌خواند و موارد خراب را کنار می‌گذارد
function loadRecent() {
  const stored = readStorage(RECENT_KEY, []);
  const list = [];
  if (!Array.isArray(stored)) {
    return list;
  }
  for (const item of stored) {
    const place = normalizePlace(item);
    if (place && list.length < MAX_RECENT) {
      list.push(place);
    }
  }
  return list;
}

// شهر را اول فهرست آخرین شهرها می‌گذارد (اگر از قبل بود، جابه‌جا می‌شود) و ذخیره می‌کند
function saveRecent(place) {
  const others = [];
  for (const item of state.recent) {
    const isSame = item.latitude === place.latitude && item.longitude === place.longitude;
    if (!isSame) {
      others.push(item);
    }
  }
  state.recent = [place, ...others].slice(0, MAX_RECENT);
  writeStorage(RECENT_KEY, state.recent);
}

// یک تقاضای GET می‌فرستد و JSON را برمی‌گرداند؛ اگر پاسخ ok نبود خطا می‌دهد
async function fetchJson(url) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error("HTTP " + response.status);
  }
  return response.json();
}

// شهر را با رابط اول جستجو می‌کند؛ اگر فیلد results نبود آرایه‌ی خالی برمی‌گرداند
async function searchCity(name) {
  const url = GEOCODING_URL + "?name=" + encodeURIComponent(name) + "&count=5&language=fa";
  const data = await fetchJson(url);
  const places = [];
  if (data && Array.isArray(data.results)) {
    for (const raw of data.results) {
      const place = normalizePlace(raw);
      if (place) {
        places.push(place);
      }
    }
  }
  return places;
}

// وضعیت هوا را می‌گیرد: اول حافظه‌ی موقت، بعد رابط دوم، و اگر آن شکست خورد داده‌ی قدیمی
async function getForecast(place) {
  const cached = readCache(place);
  const age = cached ? Date.now() - cached.time : Infinity;

  if (cached && age < CACHE_MAX_AGE_MS) {
    return { data: cached.data, status: "cache", ageMs: age };
  }

  const url = FORECAST_URL + "?latitude=" + place.latitude + "&longitude=" + place.longitude + "&current=" + CURRENT_FIELDS + "&daily=" + DAILY_FIELDS + "&timezone=auto&forecast_days=7";

  try {
    const data = await fetchJson(url);
    if (!isValidForecast(data)) {
      throw new Error("پاسخ نامعتبر");
    }
    writeCache(place, data);
    return { data: data, status: "fresh", ageMs: 0 };
  } catch (error) {
    if (cached) {
      return { data: cached.data, status: "stale", ageMs: age };
    }
    throw error;
  }
}

// پیام را در بخش پیام‌ها نشان می‌دهد؛ نوع آن info، error یا warning است
function showMessage(text, type) {
  elements.message.className = "message " + type;
  elements.message.textContent = text;
  elements.message.hidden = false;
}

// بخش پیام‌ها را پنهان می‌کند
function clearMessage() {
  elements.message.hidden = true;
  elements.message.textContent = "";
}

// حالت بارگذاری را روشن یا خاموش می‌کند؛ دکمه‌ی جستجو غیرفعال می‌شود تا تقاضای تکراری نرود
function setLoading(isLoading) {
  state.loading = isLoading;
  elements.searchButton.disabled = isLoading;
  elements.searchButton.textContent = isLoading ? "در حال دریافت…" : "جستجو";
  elements.form.setAttribute("aria-busy", String(isLoading));
  document.body.classList.toggle("loading", isLoading);
}

// کاری را فقط وقتی اجرا می‌کند که درخواست دیگری در جریان نباشد
async function runExclusive(flow, argument) {
  if (state.loading) {
    return;
  }
  setLoading(true);
  try {
    await flow(argument);
  } finally {
    setLoading(false);
  }
}

// فهرست نتایج جستجو را پنهان و خالی می‌کند
function hideChoices() {
  state.choices = [];
  elements.choicesList.replaceChildren();
  elements.choicesSection.hidden = true;
}

// نتایج جستجو را نشان می‌دهد؛ هر کدام نام شهر، استان و کشور دارد
function showChoices(places) {
  state.choices = places;
  elements.choicesList.replaceChildren();
  for (let i = 0; i < places.length; i++) {
    const item = createElement("li");
    const button = createElement("button", "choice-button");
    button.type = "button";
    button.dataset.index = String(i);
    button.append(
      createElement("span", "choice-name", places[i].name),
      createElement("span", "choice-detail", formatPlaceDetail(places[i]))
    );
    item.append(button);
    elements.choicesList.append(item);
  }
  elements.choicesSection.hidden = false;
}

// بخش هوا را پنهان می‌کند و داده‌ی نمایش‌داده‌شده را فراموش می‌کند
function hideWeather() {
  state.place = null;
  state.forecast = null;
  elements.weatherSection.hidden = true;
}

// اگر داده از حافظه‌ی موقت آمده یا قدیمی است، همین را بالای کارت می‌نویسد
function renderDataNote(result) {
  const note = elements.dataNote;
  note.classList.toggle("stale", result.status === "stale");
  if (result.status === "cache") {
    note.textContent = "داده از حافظه‌ی موقت آمده و " + formatAge(result.ageMs) + " گرفته شده است.";
    note.hidden = false;
  } else if (result.status === "stale") {
    note.textContent = "داده‌ی قدیمی: این داده " + formatAge(result.ageMs) + " گرفته شده است.";
    note.hidden = false;
  } else {
    note.textContent = "";
    note.hidden = true;
  }
}

// کارت اصلی را با هوای فعلی پر می‌کند
function renderCurrent(place, current) {
  const info = getWeatherInfo(current.weather_code);

  elements.currentCard.classList.toggle("night", Number(current.is_day) === 0);

  elements.currentPlace.textContent = formatPlaceTitle(place);
  elements.currentIcon.textContent = info.icon;
  elements.currentIcon.setAttribute("aria-label", info.text);
  elements.currentTemp.textContent = formatTemperature(current.temperature_2m, 1);
  elements.currentDescription.textContent = info.text;
  elements.currentApparent.textContent = formatTemperature(current.apparent_temperature, 1);
  elements.currentHumidity.textContent = formatPercent(current.relative_humidity_2m);
  elements.currentWind.textContent = formatNumber(current.wind_speed_10m, 1) + " کیلومتر بر ساعت";
}

// کارت کوچک روز iام را می‌سازد (داده‌ی روز iام در خانه‌ی iام هر آرایه است)
function createForecastCard(daily, index) {
  const info = getWeatherInfo(daily.weather_code[index]);
  const card = createElement("article", "forecast-card");
  const dayName = index === 0 ? "امروز" : formatWeekday(daily.time[index]);

  const icon = createElement("span", "forecast-icon", info.icon);
  icon.setAttribute("role", "img");
  icon.setAttribute("aria-label", info.text);
  icon.title = info.text;

  const maxTemp = createElement("span", "forecast-max");
  maxTemp.append(
    createElement("span", "visually-hidden", "بیشترین دما: "),
    createElement("span", "temp", formatTemperature(daily.temperature_2m_max[index], 0))
  );

  const minTemp = createElement("span", "forecast-min");
  minTemp.append(
    createElement("span", "visually-hidden", "کمترین دما: "),
    createElement("span", "temp", formatTemperature(daily.temperature_2m_min[index], 0))
  );

  const temps = createElement("div", "forecast-temps");
  temps.append(maxTemp, minTemp);

  const rain = createElement("p", "forecast-rain", "بارش " + formatPercent(daily.precipitation_probability_max[index]));

  card.append(createElement("h3", "forecast-day", dayName), icon, temps, rain);
  return card;
}

// کارت‌های پیش‌بینی هفت روز را می‌سازد و می‌چیند
function renderForecast(daily) {
  elements.forecastList.replaceChildren();
  for (let i = 0; i < daily.time.length; i++) {
    elements.forecastList.append(createForecastCard(daily, i));
  }
}

// کارت اصلی و پیش‌بینی را از روی داده‌ی نگه‌داشته‌شده رسم می‌کند، بدون هیچ تقاضایی
function renderWeather() {
  if (!state.place || !state.forecast) {
    return;
  }
  renderCurrent(state.place, state.forecast.current);
  renderForecast(state.forecast.daily);
  elements.weatherSection.hidden = false;
}

// دکمه‌های آخرین شهرها را زیر فرم می‌سازد
function renderRecent() {
  elements.recentList.replaceChildren();
  for (let i = 0; i < state.recent.length; i++) {
    const place = state.recent[i];
    const button = createElement("button", "chip", [place.name, place.admin1].filter(Boolean).join("، "));
    button.type = "button";
    button.dataset.index = String(i);
    button.title = formatPlaceTitle(place);
    elements.recentList.append(button);
  }
  elements.recentSection.hidden = state.recent.length === 0;
}

// نوشته‌ی دکمه‌ی یکا را با یکای فعلی هماهنگ می‌کند
function updateUnitButton() {
  elements.unitButton.textContent = state.unit === "C" ? "نمایش با فارنهایت (°F)" : "نمایش با سلسیوس (°C)";
}

// هوای یک شهر را می‌گیرد و نشان می‌دهد؛ جستجو، فهرست نتایج و آخرین شهرها همه از همین استفاده می‌کنند
async function weatherFlow(place) {
  hideChoices();
  hideWeather();
  showMessage("در حال دریافت وضعیت هوا…", "info");

  let result;
  try {
    result = await getForecast(place);
  } catch (error) {
    showMessage("دریافت وضعیت هوا با مشکل روبه‌رو شد. اتصال اینترنت خود را بررسی کنید و دوباره تلاش کنید.", "error");
    return;
  }

  state.place = place;
  state.forecast = result.data;
  renderWeather();
  renderDataNote(result);
  saveRecent(place);
  renderRecent();

  if (result.status === "stale") {
    showMessage("اتصال به سرویس برقرار نشد؛ آخرین داده‌ی ذخیره‌شده‌ی این شهر نمایش داده می‌شود.", "warning");
  } else {
    clearMessage();
  }
}

// شهر را جستجو می‌کند؛ بسته به تعداد نتایج یا هوا را نشان می‌دهد یا فهرست انتخاب را
async function searchFlow(name) {
  hideChoices();
  hideWeather();
  showMessage("در حال جستجوی شهر…", "info");

  let places;
  try {
    places = await searchCity(name);
  } catch (error) {
    showMessage("جستجوی شهر با مشکل روبه‌رو شد. اتصال اینترنت خود را بررسی کنید و دوباره تلاش کنید.", "error");
    return;
  }

  if (places.length === 0) {
    showMessage("شهری با این نام پیدا نشد.", "error");
  } else if (places.length === 1) {
    await weatherFlow(places[0]);
  } else {
    clearMessage();
    showChoices(places);
  }
}

// وقتی فرم ارسال می‌شود (دکمه یا Enter) جستجو را شروع می‌کند، بدون بارگذاری دوباره‌ی صفحه
function handleSubmit(event) {
  event.preventDefault();
  if (state.loading) {
    return;
  }
  const name = elements.input.value.trim();
  if (name === "") {
    hideChoices();
    showMessage("لطفاً نام یک شهر را وارد کنید.", "error");
    return;
  }
  runExclusive(searchFlow, name);
}

// وقتی روی یکی از شهرهای فهرست نتایج کلیک می‌شود هوای آن را نشان می‌دهد
function handleChoiceClick(event) {
  const button = event.target.closest(".choice-button");
  if (!button) {
    return;
  }
  const place = state.choices[Number(button.dataset.index)];
  if (place) {
    runExclusive(weatherFlow, place);
  }
}

// وقتی روی یکی از آخرین شهرها کلیک می‌شود هوای آن را نشان می‌دهد، بدون جستجوی دوباره
function handleRecentClick(event) {
  const button = event.target.closest(".chip");
  if (!button) {
    return;
  }
  const place = state.recent[Number(button.dataset.index)];
  if (place) {
    runExclusive(weatherFlow, place);
  }
}

// یکای دما را بین سلسیوس و فارنهایت عوض می‌کند و دماها را دوباره می‌نویسد، بدون تقاضای جدید
function handleUnitClick() {
  state.unit = state.unit === "C" ? "F" : "C";
  writeStorage(UNIT_KEY, state.unit);
  updateUnitButton();
  renderWeather();
}

// صفحه را آماده می‌کند و رویدادها را وصل می‌کند
function init() {
  state.unit = loadUnit();
  state.recent = loadRecent();
  updateUnitButton();
  renderRecent();

  elements.form.addEventListener("submit", handleSubmit);
  elements.choicesList.addEventListener("click", handleChoiceClick);
  elements.recentList.addEventListener("click", handleRecentClick);
  elements.unitButton.addEventListener("click", handleUnitClick);
}

init();
