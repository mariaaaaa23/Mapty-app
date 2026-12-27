'use strict';

// prettier-ignore
const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

class Workout {
  date = new Date();
  id = (Date.now() + '').slice(-10);
  clicks = 0;

  constructor(coords, distance, duration, location = '') {
    this.coords = coords;
    this.distance = distance;
    this.duration = duration;
    this.location = location;
  }

  _setDescription() {
    // prettier-ignore
    const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    this.description = `${this.type[0].toUpperCase()}${this.type.slice(1)} on ${months[this.date.getMonth()]} ${this.date.getDate()}`;
  }

  _click() {
    this.clicks++;
  }
}

class Running extends Workout {
  type = 'running';

  constructor(coords, distance, duration, cadence, location = '') {
    super(coords, distance, duration, location);
    this.cadence = cadence;
    this.calcPace();
    this._setDescription();
  }
  calcPace() {
    this.pace = this.duration / this.distance;
  }
}

class Cycling extends Workout {
  type = 'cycling';

  constructor(coords, distance, duration, elevationGain, location = '') {
    super(coords, distance, duration, location);
    this.elevationGain = elevationGain;
    this.calcSpeed();
    this._setDescription();
  }
  calcSpeed() {
    this.speed = this.duration / (this.distance / 60);
  }
}

// const run1 = new Running([12, 32], 43, 54, 76);
// const cycling1 = new Cycling([23, 54], 54, 54, 65);
// console.log(run1, cycling1);

//////////////////////////////////////////////////////////////////////////
const WEATHER_STORAGE_KEY = 'mapty_workout_weather';

class WorkoutWeatherManager {
  constructor() {
    this.weatherCache = this._loadCache();
  }

  _loadCache() {
    const raw = localStorage.getItem(WEATHER_STORAGE_KEY);
    // console.log(raw);
    if (!raw) return [];

    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  _saveCache() {
    localStorage.setItem(
      WEATHER_STORAGE_KEY,
      JSON.stringify(this.weatherCache),
    );
  }

  _todayISO() {
    return new Date().toISOString().split('T')[0];
  }

  _getCacheWeather(workoutId) {
    return (
      this.weatherCache.find(
        item => String(item.workoutId) === String(workoutId),
      ) || null
    );
  }

  async _fetchCurrentWeather(lat, lng) {
    try {
      const res = await fetch(
        `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m,weather_code`,
      );
      if (!res.ok) return null;

      const data = await res.json();
      return {
        temperature: Math.round(data.current.temperature_2m),
        code: data.current.weather_code,
      };
    } catch (err) {
      return null;
    }
  }
  async syncWorkoutWeather(workout) {
    const coords = workout?.coords;
    if (!Array.isArray(coords) || coords.length < 2) return null;
    const [lat, lng] = coords;
    const tody = this._todayISO();
    const existing = this._getCacheWeather(workout.id);

    try {
      const fresh = await this._fetchCurrentWeather(lat, lng);
      if (!fresh) {
        if (existing) {
          existing.isOfflineFallback = true;
          return existing;
        }
        return null;
      }

      const updateEntry = {
        workoutId: workout.id,
        coords: [lat, lng],
        weatherDate: tody,
        temperature: fresh.temperature,
        code: fresh.code,
        isOfflineFallback: false,
      };

      if (existing) {
        Object.assign(existing, updateEntry);
      } else {
        this.weatherCache.push(updateEntry);
      }
    } catch (err) {
      console.warn('Weather sync failed:', err);
    }
  }
  async syncAllWorkouts(workouts) {
    const safeWorkouts = Array.isArray(workouts) ? workouts : [];
    const results = await Promise.all(
      workouts.map(workout => this.syncWorkoutWeather(workout)),
    );

    return new Map(
      results.filter(Boolean).map(item => [String(item.workoutId), item]),
    );
  }
}

const weatherManager = new WorkoutWeatherManager();
// console.log(weatherManager);

function formatWeatherBadge(weather) {
  if (!weather || weather.temperature === null) {
    return '🌡️ --° (آفلاین)';
  }
  const tag = weather.isOfflineFallback ? 'کش ' : '';
  return `🌡️ ${weather.temperature}°C${tag}`;
}

async function updateWorkoutWeatherBadge(workout, weather) {
  const workoutEl = document.querySelector(`[data-id="${workout.id}"]`);
  // console.log(workoutEl);

  if (!workoutEl) return;

  const detailsContainer =
    workoutEl.querySelector('.workout__details') ||
    workoutEl.querySelector('workout_details');
  // console.log(detailsContainer);

  if (!detailsContainer) return;

  let badge = workoutEl.querySelector('.workout_weather');
  // console.log(badge);

  if (!badge) {
    badge = document.createElement('span');
    badge.className = 'workout_wheather';
    detailsContainer.appendChild(badge);
  }
  badge.textContent = formatWeatherBadge(weather);
}

async function renderWorkoutsWithWeather(workouts) {
  const weatherMap = await weatherManager.syncAllWorkouts(workouts);
  // console.log(weatherMap);

  if (!(weatherMap instanceof Map)) return;

  workouts.forEach(workout => {
    const weather =
      weatherMap.get(String(workout.id)) ??
      weatherMap.get(workout.id) ??
      weatherManager._getCacheWeather?.(workout.id);
    updateWorkoutWeatherBadge(workout, weather);
  });
}

/////////////////////////////////////////////////////////////////
//APPLICATION ARCHITECTUREconst

const form = document.querySelector('.form');
const containerWorkouts = document.querySelector('.workouts');
const inputType = document.querySelector('.form__input--type');
const inputDistance = document.querySelector('.form__input--distance');
const inputDuration = document.querySelector('.form__input--duration');
const inputCadence = document.querySelector('.form__input--cadence');
const inputElevation = document.querySelector('.form__input--elevation');
const btnDelete = document.querySelector('.btn--delete-all');
const btnShow = document.querySelector('.btn--show-all');

import {
  LeafletMap,
  TileLayer,
  Marker,
  Popup,
  LatLngBounds,
  Polyline,
  Polygon,
  CircleMarker,
} from 'leaflet';

class App {
  #map;
  #mapEvent;
  #workoutZoomLevel = 15;
  #editingWorkout = null;
  #massageType = {
    error: 'cookie--message--error',
    success: 'cookie--message--success',
  };
  #coords;
  #workouts = [];
  #markers = [];
  #mode = 'normal';
  #drawPoints = [];
  #tempLayers = [];
  #shapes = [];
  #shapeLayers = [];
  #actionBtnBackup = null;

  constructor() {
    this._getPossition();
    this._getLocalStorage();
    renderWorkoutsWithWeather(this.#workouts);
    this._getShapesLocalStorage();
    form.addEventListener('submit', this._newworkout.bind(this));
    inputType.addEventListener('change', this._toggleElevetionField);
    containerWorkouts.addEventListener('click', this._editing.bind(this));
    containerWorkouts.addEventListener(
      'change',
      this._sortedWorkout.bind(this),
    );
  }

  _getPossition(position) {
    if (navigator.geolocation)
      navigator.geolocation.getCurrentPosition(
        this._loadMap.bind(this),
        function () {
          alert('Could not get your position');
        },
      );
  }

  _loadMap(position) {
    const { latitude } = position.coords;
    const { longitude } = position.coords;

    const coords = [latitude, longitude];
    this.#coords = coords;
    // console.log(coords);

    this.#map = new LeafletMap('map').setView(coords, this.#workoutZoomLevel);

    new TileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    }).addTo(this.#map);

    this.#map.on('click', this._handleMapClick.bind(this));
    this.#workouts.forEach(work => this._renderworkoutMap(work));
    this._getShapesLocalStorage();
  }

  _showForm(mapE) {
    if (this.#mode === 'draw') return;

    if (mapE) this.#mapEvent = mapE;
    form.classList.remove('hidden');
    inputDistance.focus();
  }

  _hideForm() {
    inputDistance.value =
      inputDuration.value =
      inputCadence.value =
      inputElevation.value =
        '';

    form.classList.add('hidden');
    form.style.display = 'none';
    setTimeout(() => (form.style.display = 'grid'));
  }

  _toggleElevetionField() {
    inputCadence.closest('.form__row').classList.toggle('form__row--hidden');
    inputElevation.closest('.form__row').classList.toggle('form__row--hidden');
  }

  _editing(e) {
    const shapeBtn = e.target.closest('.btn--shape');
    // console.log(shapeBtn);
    if (shapeBtn) return this._toggleDrowMode();

    const saveBtn = e.target.closest('.btn--save-shape');
    // console.log(saveBtn);
    if (saveBtn) return this._saveShape();

    const cancelBtn = e.target.closest('.btn--cancel-shape');
    // console.log(cancelBtn);
    if (cancelBtn) return this._cancelDraw();

    const showAllBtn = e.target.closest('.btn--show-all');
    // console.log(showAllBtn);
    if (showAllBtn) return this._showAllWorkout(e);

    const deleteWorkout = e.target.closest('.btn--delete-all');
    // console.log(deleteWorkout);
    if (deleteWorkout) return this._removeAllWorkout(e);

    const deleteBtn = e.target.closest('.workout__btn--delete');
    // console.log(deleteBtn);
    if (deleteBtn) return this._removeWorkout(e);

    const editBtn = e.target.closest('.workout__btn--edit');
    // console.log(editBtn);
    if (!editBtn) return this._moveToPopup(e);

    const workoutEl = editBtn.closest('.workout');
    // console.log(workoutEl);
    if (!workoutEl) return;

    this.#editingWorkout = +workoutEl.dataset.id;
    // console.log(this.#editingWorkout);

    const workoutTarget = this.#workouts.find(
      work => Number(work.id) === this.#editingWorkout,
    );
    // console.log(workoutTarget);

    const { type, distance, duration } = this._getInputsForm();

    inputType.value = workoutTarget.type;
    inputDistance.value = workoutTarget.distance;
    inputDuration.value = workoutTarget.duration;

    if (workoutTarget.type === 'running') {
      const cadence = +inputCadence.value;
      inputCadence.value = workoutTarget.cadence;
      workoutTarget.pace = duration / distance;

      inputCadence.closest('.form__row').classList.remove('form__row--hidden');
      inputElevation.closest('.form__row').classList.add('form__row--hidden');
    }

    if (workoutTarget.type === 'cycling') {
      const elevation = +inputElevation.value;
      inputElevation.value = workoutTarget.elevationGain;
      workoutTarget.speed = duration / (distance / 60);

      inputElevation
        .closest('.form__row')
        .classList.remove('form__row--hidden');
      inputCadence.closest('.form__row').classList.add('form__row--hidden');
    }
    this._showForm();
    // this._updateWorkout(e);
  }

  _validInputs = (...inputs) => inputs.every(inp => Number.isFinite(inp));
  _allPositive = (...inputs) => inputs.every(inp => inp > 0);

  _getInputsForm() {
    const type = inputType.value;
    const distance = +inputDistance.value;
    const duration = +inputDuration.value;

    return { type, distance, duration };
  }

  //Geocode location from coordinates
  async _getLocationFormCoords(lat, lng) {
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&accept-language=en;`;
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`Geocoding HTTP error: ${res.status}`);
    }

    const data = await res.json();

    const city =
      data?.address?.city ||
      data?.address?.town ||
      data?.address?.village ||
      data?.address?.country;

    const country = data?.address?.country;

    if (!city || !country) {
      throw new Error('Incomplete location data');
    }

    return `${city}, ${country}`;
  }
  async _newworkout(e) {
    e.preventDefault();

    const { type, distance, duration } = this._getInputsForm();
    let cadence, elevation;
    let workout;

    if (this.#mode === 'draw') return;

    if (this.#editingWorkout !== null) {
      return this._updateWorkout(e);
    }

    if (!this.#mapEvent) return;
    let { lat, lng } = this.#mapEvent.latlng;

    if (type === 'running') {
      cadence = +inputCadence.value;

      if (
        !this._validInputs(distance, duration, cadence) ||
        !this._allPositive(distance, duration, cadence)
      )
        return this._showMessage(
          'error',
          'Inputs have to be positive numbers!',
        );
    }

    if (type === 'cycling') {
      elevation = +inputElevation.value;

      if (
        !this._validInputs(distance, duration, elevation) ||
        !this._allPositive(distance, duration)
      )
        return this._showMessage(
          'error',
          'Inputs have to be positive numbers!',
        );
    }

    let locationLable;
    try {
      locationLable = await this._getLocationFormCoords(lat, lng);
    } catch (err) {
      return this._showMessage(
        'error',
        'Could not resolve location. Workout was not saved.',
      );
    }

    if (type === 'running')
      workout = new Running(
        [lat, lng],
        distance,
        duration,
        cadence,
        locationLable,
      );

    if (type === 'cycling')
      workout = new Cycling(
        [lat, lng],
        distance,
        duration,
        elevation,
        locationLable,
      );

    if (!workout) return;

    this.#workouts.push(workout);
    // console.log(this.#workouts);
    this._renderworkoutMap(workout);
    this._renderworkout(workout);
    this._hideForm();
    this._showMessage('success', 'New workout saved!');
    this._setLocalStorage();
    await weatherManager.syncWorkoutWeather(workout);
    const latestWeather = weatherManager._getCacheWeather(workout.id);
    updateWorkoutWeatherBadge(workout, latestWeather);
  }

  _updateWorkout(e) {
    e.preventDefault();
    const workoutEl = e.target.closest('.workout');
    // console.log(workoutEl);
    // if (!workoutEl) return;

    const workoutIndex = this.#workouts.findIndex(
      work => Number(work.id) === this.#editingWorkout,
    );
    // console.log(workoutIndex);
    if (workoutIndex === -1) return;

    const workoutTarget = this.#workouts[workoutIndex];
    // console.log(workoutTarget);
    if (!workoutTarget) return;

    const { type, distance, duration } = this._getInputsForm();
    const [lat, lng] = workoutTarget.coords;
    let updateWorkout;

    if (type === 'running') {
      const cadence = +inputCadence.value;

      if (
        !this._validInputs(distance, duration, cadence) ||
        !this._allPositive(distance, duration, cadence)
      )
        return this._showMessage(
          'error',
          'Inputs have to be positive numbers!',
        );

      updateWorkout = new Running(
        [lat, lng],
        distance,
        duration,
        cadence,
        workoutTarget.location,
      );
    }

    if (type === 'cycling') {
      const elevation = +inputElevation.value;

      if (
        !this._validInputs(distance, duration, elevation) ||
        !this._allPositive(distance, duration)
      )
        return this._showMessage(
          'error',
          'Inputs have to be positive numbers!',
        );

      updateWorkout = new Cycling(
        [lat, lng],
        distance,
        duration,
        elevation,
        workoutTarget.location,
      );
    }

    if (!updateWorkout) return;
    // console.log(updateWorkout);

    this.#workouts[workoutIndex] = updateWorkout;

    updateWorkout.id = workoutTarget.id;
    updateWorkout.date = workoutTarget.date;
    updateWorkout.coords = workoutTarget.coords;
    updateWorkout.location = workoutTarget.location || '';

    this._setLocalStorage();
    this._hideForm();
    this._updateRenderWorkoutMap(updateWorkout);
    this._updateRenderWorkout(updateWorkout);
    this._showMessage('success', 'Changes saved!');
    this.#editingWorkout = null;
  }

  _removeWorkout(e) {
    e.preventDefault();

    const workoutEl = e.target.closest('.workout');
    // console.log(workoutEl);
    if (!workoutEl) return;

    const id = Number(workoutEl.dataset.id);
    // console.log(id);

    this._removeWorkoutList(id);
    this._removeWorkoutMap(id);

    workoutEl.remove();
    this._setLocalStorage();
    this._showMessage('success', 'Workout delted!');

    weatherManager.weatherCache = weatherManager.weatherCache.filter(
      item => Number(item.workoutId) !== id,
    );

    weatherManager._saveCache();
  }

  _removeWorkoutList(id) {
    const workoutIndex = this.#workouts.findIndex(
      work => Number(work.id) === id,
    );
    // console.log(workoutIndex);
    if (workoutIndex === -1) return;

    this.#workouts.splice(workoutIndex, 1);
  }

  _removeWorkoutMap(id) {
    const markerIndex = this.#markers.findIndex(mark => Number(mark.id) === id);
    // console.log(markerIndex);

    if (markerIndex === -1) return;

    const markerTarget = this.#markers[markerIndex];
    if (!markerTarget) return;

    this.#markers.splice(markerIndex, 1);

    markerTarget.marker.remove();
  }

  _removeAllWorkout(e) {
    e.preventDefault();

    const workoutEl = document.querySelectorAll('.workout');
    // console.log(workoutEl);

    workoutEl.forEach(el => el.remove());

    this.#markers.forEach(mark => mark.marker.remove());

    this._removeLocalStorage();
    this._showMessage('success', 'All workout cleard!');

    weatherManager.weatherCache = [];
    weatherManager._saveCache();
  }

  _renderworkoutMap(workout) {
    // console.log(lat, lng);
    const locationLine = workout.location ? `<br>📍 ${workout.location}` : '';

    const popup = new Popup({
      maxWidth: 250,
      minWidth: 100,
      autoClose: false,
      closeOnClick: false,
      className: `${workout.type}-popup`,
    }).setContent(
      `${workout.type === 'running' ? '🏃‍♂️' : '🚴‍♀️'} ${workout.description} ${locationLine}`,
    );
    const marker = new Marker(workout.coords)
      .addTo(this.#map)
      .bindPopup(popup)
      .openPopup();

    this.#markers.push({
      id: workout.id,
      date: workout.date,
      coords: workout.coords,
      marker,
      popup,
    });
    // console.log(this.#markers);
  }

  _updateRenderWorkoutMap(workout) {
    const workoutEl = containerWorkouts.querySelector(
      `[data-id="${this.#editingWorkout}"]`,
    );
    // console.log(workoutEl);
    // if (!workoutEl) return;

    const markerIndex = this.#markers.findIndex(
      mark => Number(mark.id) === this.#editingWorkout,
    );
    // console.log(markerIndex);
    if (markerIndex === -1) return;

    const markerTarget = this.#markers[markerIndex];
    // console.log(markerTarget);
    if (!markerTarget) return;

    const workoutIndex = this.#workouts.findIndex(
      work => Number(work.id) === this.#editingWorkout,
    );
    // console.log(workoutIndex);
    if (workoutIndex === -1) return;

    const workoutTarget = this.#workouts[workoutIndex];
    // console.log(workoutTarget);
    if (!workoutTarget) return;

    // console.log(markerTarget.marker);
    markerTarget.marker.remove();

    const locationLine = workout.location ? `<br>📍 ${workout.location}` : '';

    const popup = new Popup({
      maxWidth: 250,
      minWidth: 100,
      autoClose: false,
      closeOnClick: false,
      className: `${workoutTarget.type}-popup`,
    }).setContent(
      `${workoutTarget.type === 'running' ? '🏃‍♂️' : '🚴‍♀️'} ${workoutTarget.description} ${locationLine}`,
    );
    const marker = new Marker(workoutTarget.coords)
      .addTo(this.#map)
      .bindPopup(popup)
      .openPopup();

    this.#markers[markerIndex] = {
      id: markerTarget.id,
      date: markerTarget.date,
      coords: markerTarget.coords,
      marker: marker,
      popup: popup,
    };
  }

  _generalWorkout(workout) {
    const locationBadge = workout.location
      ? `<span class="workout__location"> ${workout.location}</span>`
      : '';

    let html = `<li class="workout workout--${workout.type}" data-id="${workout.id}">
  <button type="button" class="workout__btn--edit popup__btn">edit</button>
  <button type="button" class="workout__btn--delete popup__btn" aria-lable="Delete workout">×</button>
        <h2 class="workout__title">${workout.description}</h2>
        <div class="workout__details">
          <span class="workout__icon">${workout.type === 'running' ? '🏃‍♂️' : '🚴‍♀️'}</span>
          <span class="workout__value">${workout.distance}</span>
          <span class="workout__unit">km</span>
        </div>
        <div class="workout__details">
          <span class="workout__icon">⏱</span>
          <span class="workout__value">${workout.duration} ${locationBadge}</span>
          <span class="workout__unit">min</span>
        </div>`;

    return html;
  }

  _workoutDetails(icon, value, unit) {
    return `
      <span class="workout__icon">${icon}</span>
          <span class="workout__value">${value}</span>
          <span class="workout__unit">${unit}</span>
    `;
  }

  _renderworkout(workout) {
    let html = this._generalWorkout(workout);
    if (workout.type === 'running') {
      html += this._workoutDetails('⚡️', workout.pace.toFixed(1), 'min/km');
      html += this._workoutDetails('🦶🏼', workout.cadence, 'spm');

      // `
      //  <div class="workout__details">
      //       <span class="workout__icon">⚡️</span>
      //       <span class="workout__value">${workout.pace.toFixed(1)}</span>
      //       <span class="workout__unit">min/km</span>
      //     </div>
      //     <div class="workout__details">
      //       <span class="workout__icon">🦶🏼</span>
      //       <span class="workout__value">${workout.cadence}</span>
      //       <span class="workout__unit">spm</span>
      //     </div>
      // `;
    }

    if (workout.type === 'cycling') {
      html += this._workoutDetails('⚡️', workout.speed.toFixed(1), 'km/h');
      html += this._workoutDetails('⛰', workout.elevationGain, 'm');
      // `
      //  <div class="workout__details">
      //        <span class="workout__icon">⚡️</span>
      //        <span class="workout__value">${workout.speed.toFixed(1)}</span>
      //        <span class="workout__unit">km/h</span>
      //      </div>
      //      <div class="workout__details">
      //        <span class="workout__icon">⛰</span>
      //        <span class="workout__value">${workout.elevationGain}</span>
      //        <span class="workout__unit">m</span>
      //      </div>
      //  `;
    }

    form.insertAdjacentHTML('afterend', html);
  }

  _updateRenderWorkout(workout) {
    const workoutEl = containerWorkouts.querySelector(
      `[data-id="${this.#editingWorkout}"]`,
    );
    // console.log(workoutEl);
    if (!workoutEl) return;

    const workoutIndex = this.#workouts.findIndex(
      work => Number(work.id) === this.#editingWorkout,
    );
    // console.log(workoutIndex);
    if (workoutIndex === -1) return;

    const workoutTarget = this.#workouts[workoutIndex];
    // console.log(workoutTarget);
    if (!workoutTarget) return;

    let html = this._generalWorkout(workoutTarget);

    if (workoutTarget.type === 'running') {
      html += this._workoutDetails('⚡️', workout.pace.toFixed(1), 'min/km');
      html += this._workoutDetails('🦶🏼', workout.cadence, 'spm');
    }

    if (workoutTarget.type === 'cycling') {
      html += this._workoutDetails('⚡️', workout.speed.toFixed(1), 'km/h');
      html += this._workoutDetails('⛰', workout.elevationGain, 'm');
    }

    workoutEl.outerHTML = html;
  }

  async _sortedWorkout(e) {
    const sortEl = e.target.closest('#sort-field');
    // console.log(sortEl);
    if (!sortEl) return;

    const workout = sortEl.value;
    // console.log(workout);
    if (!workout) return;

    const sortWorkout = this._sortedWorkoutDetails(workout);

    // console.log(sortWorkout);
    containerWorkouts.querySelectorAll('.workout').forEach(el => el.remove());

    const orderedWorkouts = [...sortWorkout].reverse();
    orderedWorkouts.forEach(work => this._renderworkout(work));

    await renderWorkoutsWithWeather(orderedWorkouts);
  }

  _sortedWorkoutDetails(field) {
    const copyWorkout = [...this.#workouts];

    if (field === 'default') return copyWorkout;

    if (field === 'distance' || field === 'duration')
      return copyWorkout.sort((a, b) => a[field] - b[field]);

    if (field === 'speed')
      return copyWorkout.sort((a, b) => {
        let valA, valB;
        a.type === 'running' ? (valA = a.pace) : (valA = a.speed);
        b.type === 'running' ? (valB = b.pace) : (valB = b.speed);
        return valA - valB;
      });
    return copyWorkout;
  }

  _moveToPopup(e) {
    const workoutEl = e.target.closest('.workout');
    // console.log(workoutEl);

    if (!workoutEl) return;

    const workout = this.#workouts.find(
      work => work.id === workoutEl.dataset.id,
    );
    // console.log(workout);

    this.#map.setView(workout.coords, this.#workoutZoomLevel, {
      animate: true,
      pan: {
        duration: 1,
      },
    });
  }

  _rebuildWorkout(data) {
    return data
      .map(work => {
        let workout;
        if (work.type === 'running') {
          workout = new Running(
            work.coords,
            work.distance,
            work.duration,
            work.cadence,
            work.location || '',
          );
        }

        if (work.type === 'cycling') {
          workout = new Cycling(
            work.coords,
            work.distance,
            work.duration,
            work.elevationGain,
            work.location || '',
          );
        }

        if (!workout) return null;
        workout.id = work.id;
        workout.date = work.date;
        workout.clicks = work.clicks || 0;
        workout.location = work.location || '';

        return workout;
      })
      .filter(Boolean);
  }

  _showMessage(type, messages) {
    const message = document.createElement('div');
    message.classList.add(
      'cookie--message',
      'cookie--message--visible',
      `${this.#massageType[type] ?? this.#massageType.type}`,
    );
    message.innerHTML = `<span class="cookie--message__text">${messages}</span>
    <button class="cookie--message--btn">Got it!</button>
    `;

    document.body.prepend(message);
    const cookieBtn = document.querySelector('.cookie--message--btn');
    // console.log(cookieBtn);

    cookieBtn.addEventListener('click', () => message.remove());

    setTimeout(() => message.remove(), 3000);
  }

  _showAllWorkout(e) {
    e.preventDefault();

    if (this.#markers.length === 0)
      return this.#map.setView(this.#coords, this.#workoutZoomLevel);

    if (this.#markers.length === 1)
      return this.#map.setView(this.#markers[0].coords, this.#workoutZoomLevel);

    if (this.#markers.length > 1) {
      const bounds = new LatLngBounds([]);
      this.#markers.forEach(marker => bounds.extend([marker.coords]));
      this.#map.fitBounds(bounds, {
        maxZoom: 16,
        paddingTopLeft: [80, 32],
        paddingBottomRight: [60, 60],
      });
    }
  }

  _toggleDrowMode() {
    if (this.#mode === 'normal') {
      this.#mode = 'draw';
      this.#drawPoints = [];
      this._clearTempLayer();
      this._hideForm();
      this._syncModeUI('draw');
    } else {
      this._cancelDraw();
    }
  }

  _syncModeUI(mode) {
    const shapeBtn = document.querySelector('.btn--shape');
    // console.log(shapeBtn);
    const shawAllBtn =
      document.querySelector('.btn--show-all') ||
      document.querySelector('.btn--save-shape');
    // console.log(shawAllBtn);

    const deleteAllBtn =
      document.querySelector('.btn--delete-all') ||
      document.querySelector('.btn--cancel-shape');
    // console.log(deleteAllBtn);

    if (!shapeBtn || !shawAllBtn || !deleteAllBtn) return;

    const isDraw = mode === 'draw';

    if (!this.#actionBtnBackup) {
      this.#actionBtnBackup = {
        shawAllText: shawAllBtn.textContent.trim(),
        daleteAllText: deleteAllBtn.textContent.trim(),
      };
    }

    shapeBtn.dataset.mode = mode;
    shapeBtn.classList.toggle('btn--active', isDraw);
    shapeBtn.textContent = isDraw ? 'drawing' : 'shape';

    shawAllBtn.dataset.mode = mode;
    shawAllBtn.textContent = isDraw
      ? 'Save'
      : this.#actionBtnBackup.shawAllText;
    shawAllBtn.classList.toggle('btn--show-all', !isDraw);
    shawAllBtn.classList.toggle('btn--save-shape', isDraw);

    deleteAllBtn.dataset.mode = mode;
    deleteAllBtn.textContent = isDraw
      ? 'Cancel'
      : this.#actionBtnBackup.daleteAllText;
    deleteAllBtn.classList.toggle('btn--delete-all', !isDraw);
    deleteAllBtn.classList.toggle('btn--cancel-shape', isDraw);
  }

  _handleMapClick(mapE) {
    if (this.#mode === 'draw') {
      const { lat, lng } = mapE.latlng;
      this.#drawPoints.push([lat, lng]);
      this._renderTempPreview();
      return;
    }

    this._showForm(mapE);
  }

  _saveShape() {
    const len = this.#drawPoints.length;

    if (len === 0) return;

    if (len === 1)
      return this._showMessage(
        'error',
        'Select at least 2 points to draw a shape!',
      );

    const type = len === 2 ? 'line' : 'polygon';
    const shapeData = {
      id: Date.now().toString(),
      type,
      coords: [...this.#drawPoints],
    };

    this.#shapes.push(shapeData);
    this._renderShape(shapeData);
    this._setShapesLocalStorage();

    this.#drawPoints = [];
    this._clearTempLayer();
    this.#mode = 'normal';
    this._syncModeUI('normal');
  }

  _cancelDraw() {
    this.#drawPoints = [];
    this._clearTempLayer();
    this.#mode = 'normal';
    this._syncModeUI('normal');
  }

  _renderShape(shape) {
    if (!this.#map) return;

    const style = { color: 'red', weight: 3 };

    const layer =
      shape.type === 'line'
        ? new Polyline(shape.coords, style).addTo(this.#map)
        : new Polygon(shape.coords, { ...style, fillOpacity: 0.25 }).addTo(
            this.#map,
          );

    this.#shapeLayers.push(layer);
  }

  _renderTempPreview() {
    if (!this.#map) return;
    this._clearTempLayer();

    const len = this.#drawPoints.length;
    const style = { color: '#b80000', dashArray: '6, 6' };

    if (len === 1) {
      const marker = new CircleMarker(this.#drawPoints[0], {
        radius: 5,
        ...style,
      }).addTo(this.#map);
      this.#tempLayers.push(marker);
    } else if (len === 2) {
      const line = new Polyline(this.#drawPoints, style).addTo(this.#map);
      this.#tempLayers.push(line);
    } else if (len >= 3) {
      const poly = new Polygon(this.#drawPoints, {
        ...style,
        fillOpacity: 0.15,
      }).addTo(this.#map);
      this.#tempLayers.push(poly);
    }
  }

  _clearTempLayer() {
    if (!this.#map) return;

    this.#tempLayers.forEach(layer => this.#map.removeLayer(layer));
    this.#tempLayers = [];
  }

  _setShapesLocalStorage() {
    if (this.#shapes.length === 0) return;
    localStorage.setItem('shapes', JSON.stringify(this.#shapes));
  }

  _getShapesLocalStorage() {
    const data = JSON.parse(localStorage.getItem('shapes'));

    if (!Array.isArray(data) || data.length === 0) return;

    this.#shapes = data;
    this.#shapes.forEach(shape => this._renderShape(shape));
  }

  _setLocalStorage() {
    localStorage.setItem('workouts', JSON.stringify(this.#workouts));
  }

  _getLocalStorage() {
    const data = JSON.parse(localStorage.getItem('workouts'));

    if (!data) return;

    this.#workouts = this._rebuildWorkout(data);

    this.#workouts.forEach(work => this._renderworkout(work));
  }

  _removeLocalStorage() {
    localStorage.removeItem('workouts');

    this.#shapeLayers.forEach(layer => this.#map.removeLayer(layer));
    this.#shapeLayers = [];

    this.#shapes = [];
    localStorage.removeItem('shapes');
  }

  reset() {
    localStorage.removeItem('workouts');
    localStorage.removeItem(WEATHER_STORAGE_KEY);
    location.reload();
  }
}

const app = new App();
