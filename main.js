import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

// Simulation Configuration & Environmental Constants

const CONFIG = {
    N: 5,
    R: 1.0,
    D: 2.02,
    L: 10.0,
    PIVOT_Y: 12.0,
    SPREAD: 2.5,
    GRAVITY: 9.81,
    MASS: 1.0,
    DAMPING_REAL: 0.9999,
    PHYSICS_SUBSTEPS: 60,
    WAVE_SPEED: 40.0
};

// Application State Enums
const MODES = { REALISTIC: 1, ENERGY: 2, FORCES: 3, DEBUG: 4, SPLIT: 5 };
const LAYERS = { COMMON: 0, REAL: 1, ENERGY: 2, FORCES: 3, DEBUG: 4 };

// Reactive Global Application State
const STATE = {
    mode: MODES.REALISTIC,
    paused: false,
    stepRequested: false,
    timeScale: 1.0,
    selectedId: 0,
    isDragging: false,
    baselineEnergy: 0,
    sysKE: 0,
    sysPE: 0,
    sysTotal: 0,
    energyError: 0,
    optVel: true,
    optMom: true,
    optForce: true,
    optBars: true,
    optNet: true,
    optConserve: true,
    graphMode: 'system'
};
// ==========================================================================
// 1. AudioEngine Class - Physics-Driven Procedural Audio Synthesis
// ==========================================================================
class AudioEngine {
    constructor() {
        const AudioContext = window.AudioContext || window.webkitAudioContext;
        this.ctx = new AudioContext();
        
        // Master Gain to prevent global clipping
        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = 0.7; // Headroom
        this.masterGain.connect(this.ctx.destination);

        this.lastPlayTime = 0;
        this.cooldown = 0.008; // 8ms cooldown for rapid sequential impacts
    }

    resume() {
        if (this.ctx.state === 'suspended') {
            this.ctx.resume();
        }
    }

    playCollision(event) {
        const now = this.ctx.currentTime;
        
        // Cooldown check (Spam Prevention)
        if (now - this.lastPlayTime < this.cooldown) return;
        this.lastPlayTime = now;

        // --- Physical Audio Mappings ---
        const impulse = Math.min(Math.max(event.impulse, 0), 10.0);
        if (impulse < 0.05) return; // Ignore micro-collisions noise

        const volume = Math.min(impulse * 0.25, 1.0);
        const pitchMult = 0.8 + impulse * 0.15;
        const resonance = Math.sqrt(impulse);

        // Spatial Audio Layer (Stereo Panning based on X Position)
        // Normalize position based on system width (approx -5 to 5)
        const panValue = Math.max(-1, Math.min(1, event.pos.x / ((CONFIG.N * CONFIG.D) / 2)));
        const panner = this.ctx.createStereoPanner();
        panner.pan.value = panValue;
        panner.connect(this.masterGain);

        // Trigger Layers
        this.playTransient(now, volume, panner);
        this.playMetalResonance(now, volume, pitchMult, resonance, panner);
        this.playWavePropagation(now, volume, event.dir, panner);
    }

    // Layer A: Impact transient (Sharp click/attack)
    playTransient(time, vol, outputNode) {
        const bufferSize = this.ctx.sampleRate * 0.05; // 50ms burst
        const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
        const data = buffer.getChannelData(0);
        
        for (let i = 0; i < bufferSize; i++) {
            // White noise with exponential decay baked in
            data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (bufferSize * 0.15));
        }

        const noiseSource = this.ctx.createBufferSource();
        noiseSource.buffer = buffer;

        // Highpass filter for that "click" sound
        const filter = this.ctx.createBiquadFilter();
        filter.type = 'highpass';
        filter.frequency.value = 5000;

        const gain = this.ctx.createGain();
        gain.gain.setValueAtTime(vol * 0.8, time);
        gain.gain.exponentialRampToValueAtTime(0.001, time + 0.04);

        noiseSource.connect(filter);
        filter.connect(gain);
        gain.connect(outputNode);

        noiseSource.start(time);
    }

    // Layer B & C: Metal resonance and body vibration
    playMetalResonance(time, vol, pitchMult, res, outputNode) {
        // Typical modal frequencies for a steel ball impact
        const frequencies = [600, 1400, 3200, 4800];
        const baseDuration = 0.1 + res * 0.4;

        frequencies.forEach((freq, index) => {
            const osc = this.ctx.createOscillator();
            osc.type = index === 0 ? 'sine' : 'triangle'; // Fundemental is sine, overtones are triangle
            osc.frequency.value = freq * pitchMult;

            const gain = this.ctx.createGain();
            // Higher frequencies have lower volume and shorter decay
            const overtoneDecay = baseDuration / (index + 1);
            const overtoneVol = vol * (0.4 / (index + 1));

            gain.gain.setValueAtTime(overtoneVol, time);
            gain.gain.exponentialRampToValueAtTime(0.0001, time + overtoneDecay);

            osc.connect(gain);
            gain.connect(outputNode);

            osc.start(time);
            osc.stop(time + overtoneDecay);
        });

        // Layer C: Low frequency thud
        const bodyOsc = this.ctx.createOscillator();
        bodyOsc.type = 'sine';
        bodyOsc.frequency.value = 120 * pitchMult;
        
        const bodyGain = this.ctx.createGain();
        bodyGain.gain.setValueAtTime(vol * 0.5, time);
        bodyGain.gain.exponentialRampToValueAtTime(0.001, time + 0.15);

        bodyOsc.connect(bodyGain);
        bodyGain.connect(outputNode);
        
        bodyOsc.start(time);
        bodyOsc.stop(time + 0.15);
    }

    // Layer D: Wave propagation ambience (Subtle pressure sweep)
    playWavePropagation(time, vol, dir, outputNode) {
        const sweepOsc = this.ctx.createOscillator();
        sweepOsc.type = 'sine';

        const startFreq = dir > 0 ? 300 : 800;
        const endFreq = dir > 0 ? 800 : 300;

        sweepOsc.frequency.setValueAtTime(startFreq, time);
        sweepOsc.frequency.exponentialRampToValueAtTime(endFreq, time + 0.12);

        const gain = this.ctx.createGain();
        gain.gain.setValueAtTime(0, time);
        gain.gain.linearRampToValueAtTime(vol * 0.15, time + 0.03);
        gain.gain.linearRampToValueAtTime(0.001, time + 0.12);

        // Independent spatial sweep for the wave
        const sweepPanner = this.ctx.createStereoPanner();
        sweepPanner.pan.setValueAtTime(dir > 0 ? -0.4 : 0.4, time);
        sweepPanner.pan.linearRampToValueAtTime(dir > 0 ? 0.4 : -0.4, time + 0.12);

        sweepOsc.connect(gain);
        gain.connect(sweepPanner);
        sweepPanner.connect(this.masterGain);

        sweepOsc.start(time);
        sweepOsc.stop(time + 0.12);
    }
}

// ==========================================================================
// 2. RenderEngine Class
// ==========================================================================
class RenderEngine {
    constructor() {
        this.container = document.getElementById('canvas-container');
        this.scene = new THREE.Scene();
        this.scene.background = new THREE.Color(0x09090b);

        this.camera = new THREE.PerspectiveCamera(40, window.innerWidth / window.innerHeight, 0.1, 1000);
        this.camera.position.set(0, 10, 38);

        this.renderer = new THREE.WebGLRenderer({
            antialias: true,
            alpha: false,
            powerPreference: "high-performance"
        });
        this.renderer.setPixelRatio(window.devicePixelRatio);
        this.renderer.setSize(window.innerWidth, window.innerHeight);
        this.renderer.shadowMap.enabled = true;
        this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
        this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
        this.container.appendChild(this.renderer.domElement);

        const pmremGenerator = new THREE.PMREMGenerator(this.renderer);
        pmremGenerator.compileEquirectangularShader();
        this.scene.environment = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;

        this.scene.add(new THREE.AmbientLight(0xffffff, 0.2));

        const directionalLight = new THREE.DirectionalLight(0xffffff, 2.5);
        directionalLight.position.set(10, 20, 15);
        directionalLight.castShadow = true;
        directionalLight.shadow.mapSize.width = 2048;
        directionalLight.shadow.mapSize.height = 2048;
        directionalLight.shadow.bias = -0.0005;
        this.scene.add(directionalLight);

        this.controls = new OrbitControls(this.camera, this.renderer.domElement);
        this.controls.enableDamping = true;
        this.controls.dampingFactor = 0.05;
        this.controls.maxPolarAngle = Math.PI / 2 + 0.05;
        this.controls.minDistance = 15;
        this.controls.maxDistance = 60;

        window.addEventListener('resize', () => this.handleResize());
    }

    handleResize() {
        this.camera.aspect = window.innerWidth / window.innerHeight;
        this.camera.updateProjectionMatrix();
        this.renderer.setSize(window.innerWidth, window.innerHeight);
    }

    render() {
        const width = window.innerWidth;
        const height = window.innerHeight;

        if (STATE.mode === MODES.SPLIT) {
            this.renderer.setViewport(0, 0, width / 2, height);
            this.renderer.setScissor(0, 0, width / 2, height);
            this.renderer.setScissorTest(true);

            this.camera.layers.set(LAYERS.COMMON);
            this.camera.layers.enable(LAYERS.REAL);
            this.renderer.render(this.scene, this.camera);

            this.renderer.setViewport(width / 2, 0, width / 2, height);
            this.renderer.setScissor(width / 2, 0, width / 2, height);

            this.camera.layers.set(LAYERS.COMMON);
            this.camera.layers.enable(LAYERS.ENERGY);
            this.camera.layers.enable(LAYERS.FORCES);
            this.camera.layers.enable(LAYERS.DEBUG);
            this.renderer.render(this.scene, this.camera);
        } else {
            this.renderer.setViewport(0, 0, width, height);
            this.renderer.setScissorTest(false);
            this.camera.layers.set(LAYERS.COMMON);

            if (STATE.mode === MODES.REALISTIC) this.camera.layers.enable(LAYERS.REAL);
            if (STATE.mode === MODES.ENERGY) this.camera.layers.enable(LAYERS.ENERGY);
            if (STATE.mode === MODES.FORCES) this.camera.layers.enable(LAYERS.FORCES);
            if (STATE.mode === MODES.DEBUG) {
                this.camera.layers.enable(LAYERS.ENERGY);
                this.camera.layers.enable(LAYERS.FORCES);
                this.camera.layers.enable(LAYERS.DEBUG);
            }
            this.renderer.render(this.scene, this.camera);
        }
    }
}

// ==========================================================================
// 3. PhysicsEngine Class - Mathematical Simulation & Collisions
// ==========================================================================
class PhysicsEngine {
    constructor(audioEngine) {
        this.audio = audioEngine;
        this.balls = [];
        this.collisionEvents = [];

        for (let i = 0; i < CONFIG.N; i++) {
            const pivotX = (i - (CONFIG.N - 1) / 2) * CONFIG.D;
            this.balls.push({
                id: i,
                pivotX,
                theta: 0,
                omega: 0,
                pos: new THREE.Vector3(pivotX, CONFIG.PIVOT_Y - CONFIG.L, 0),
                ke: 0,
                pe: 0
            });
        }
    }

    calculateEnergy() {
        let cumulativeKE = 0;
        let cumulativePE = 0;

        this.balls.forEach(ball => {
            const linearVelocity = ball.omega * CONFIG.L;
            ball.ke = 0.5 * CONFIG.MASS * linearVelocity * linearVelocity;
            ball.pe = CONFIG.MASS * CONFIG.GRAVITY * (CONFIG.L - CONFIG.L * Math.cos(ball.theta));

            cumulativeKE += ball.ke;
            cumulativePE += ball.pe;
        });

        STATE.sysKE = cumulativeKE;
        STATE.sysPE = cumulativePE;
        STATE.sysTotal = cumulativeKE + cumulativePE;

        if (STATE.baselineEnergy > 0) {
            STATE.energyError = ((STATE.sysTotal - STATE.baselineEnergy) / STATE.baselineEnergy) * 100;
        } else {
            STATE.energyError = 0;
        }
    }

    normalizeEnergy() {
        if (!STATE.optConserve || STATE.isDragging || STATE.baselineEnergy === 0) return;

        const targetKE = STATE.baselineEnergy - STATE.sysPE;
        if (targetKE <= 0 || STATE.sysKE <= 0) return;

        const correctionRatio = Math.sqrt(targetKE / STATE.sysKE);
        if (Math.abs(1.0 - correctionRatio) < 0.1) {
            this.balls.forEach(ball => {
                if (Math.abs(ball.omega) > 0.01) ball.omega *= correctionRatio;
            });
        }
        this.calculateEnergy();
    }

    step(dt) {
        if (STATE.paused && !STATE.stepRequested) return;

        const subDeltaTime = (dt * STATE.timeScale) / CONFIG.PHYSICS_SUBSTEPS;
        this.collisionEvents = []; 
        let frameImpulseDetected = false; // Limit visual events to one per render frame

        // Substepping integration loop
        for (let step = 0; step < CONFIG.PHYSICS_SUBSTEPS; step++) {
            this.balls.forEach((ball) => {
                if (ball.id === STATE.selectedId && STATE.isDragging) {
                    ball.omega = 0;
                } else {
                    const angularAcceleration = -(CONFIG.GRAVITY / CONFIG.L) * Math.sin(ball.theta);
                    ball.omega += angularAcceleration * subDeltaTime;

                    if (!STATE.optConserve) ball.omega *= CONFIG.DAMPING_REAL;
                    ball.theta += ball.omega * subDeltaTime;
                }
                ball.pos.set(
                    ball.pivotX + CONFIG.L * Math.sin(ball.theta),
                    CONFIG.PIVOT_Y - CONFIG.L * Math.cos(ball.theta),
                    0
                );
            });

            // Boundary Constraint Resolver passes
            for (let pass = 0; pass < 3; pass++) {
                for (let i = 0; i < CONFIG.N - 1; i++) {
                    const b1 = this.balls[i];
                    const b2 = this.balls[i + 1];
                    const dx = b2.pos.x - b1.pos.x;
                    const dy = b2.pos.y - b1.pos.y;
                    const distance = Math.sqrt(dx * dx + dy * dy);

                    if (distance < 2 * CONFIG.R) {
                        // 1. Positional Correction Constraint (Resolve Overlap)
                        const overlapTheta = (2 * CONFIG.R - distance) / CONFIG.L;

                        if (i === STATE.selectedId && STATE.isDragging) {
                            b2.theta += overlapTheta;
                        } else if (i + 1 === STATE.selectedId && STATE.isDragging) {
                            b1.theta -= overlapTheta;
                        } else {
                            b1.theta -= overlapTheta / 2;
                            b2.theta += overlapTheta / 2;
                        }

                        b1.pos.set(b1.pivotX + CONFIG.L * Math.sin(b1.theta), CONFIG.PIVOT_Y - CONFIG.L * Math.cos(b1.theta), 0);
                        b2.pos.set(b2.pivotX + CONFIG.L * Math.sin(b2.theta), CONFIG.PIVOT_Y - CONFIG.L * Math.cos(b2.theta), 0);

                        // 2. True Velocity Impulse Solver
                        const normalX = dx / distance;
                        const normalY = dy / distance;

                        let v1x = CONFIG.L * b1.omega * Math.cos(b1.theta);
                        let v1y = CONFIG.L * b1.omega * Math.sin(b1.theta);
                        let v2x = CONFIG.L * b2.omega * Math.cos(b2.theta);
                        let v2y = CONFIG.L * b2.omega * Math.sin(b2.theta);

                        const relativeVelocityNormal = (v2x - v1x) * normalX + (v2y - v1y) * normalY;

                        if (relativeVelocityNormal < 0) {
                            // Coefficient of restitution
                            const restitution = 1.0; 
                            // Impulse magnitude j = -(1+e)*Vrel / (1/m1 + 1/m2)
                            const j = -(1 + restitution) * relativeVelocityNormal / (1/CONFIG.MASS + 1/CONFIG.MASS);

                            if (Math.abs(j) > 0.15) {
                                // Trigger Audio immediately from Physics Engine (No visualizer dependency)
                                if (this.audio) {
                                    this.audio.playCollision({
                                        impulse: j,
                                        pos: b1.pos.clone().lerp(b2.pos, 0.5),
                                        dir: b1.omega > 0 ? 1 : -1
                                    });
                                }

                                // Push event for visualizer ONLY once per frame to prevent visual overlap spam
                                if (!frameImpulseDetected) {
                                    frameImpulseDetected = true;
                                    this.collisionEvents.push({
                                        b1Id: i,
                                        b2Id: i + 1,
                                        pos: b1.pos.clone().lerp(b2.pos, 0.5),
                                        normal: new THREE.Vector3(normalX, normalY, 0),
                                        impulse: j,
                                        v1_in: Math.sqrt(v1x * v1x + v1y * v1y) * Math.sign(b1.omega),
                                        v2_in: Math.sqrt(v2x * v2x + v2y * v2y) * Math.sign(b2.omega),
                                        dir: b1.omega > 0 ? 1 : -1
                                    });
                                }
                            }

                            // Apply Velocity correction
                            v1x -= (j / CONFIG.MASS) * normalX;
                            v1y -= (j / CONFIG.MASS) * normalY;
                            v2x += (j / CONFIG.MASS) * normalX;
                            v2y += (j / CONFIG.MASS) * normalY;

                            b1.omega = (v1x * Math.cos(b1.theta) + v1y * Math.sin(b1.theta)) / CONFIG.L;
                            b2.omega = (v2x * Math.cos(b2.theta) + v2y * Math.sin(b2.theta)) / CONFIG.L;
                        }
                    }
                }
            }
        }

        this.calculateEnergy();
        this.normalizeEnergy();
        STATE.stepRequested = false;
    }
}

// ==========================================================================
// 4. Visualizer Class - Mesh Render Generation & Telemetry Overlays
// ==========================================================================
class Visualizer {
    constructor(engine, physics) {
        this.scene = engine.scene;
        this.physics = physics;

        this.materials = {
            base: new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.8 }),
            real: new THREE.MeshPhysicalMaterial({ color: 0xffffff, metalness: 1.0, roughness: 0.05, clearcoat: 1.0 }),
            energy: new THREE.MeshPhongMaterial({ color: 0x0000ff, shininess: 100 }),
            force: new THREE.MeshStandardMaterial({ color: 0x222222, roughness: 0.9, transparent: true }),
            ke: new THREE.MeshBasicMaterial({ color: 0xff3366 }),
            pe: new THREE.MeshBasicMaterial({ color: 0x3399ff })
        };

        const glowCanvas = document.createElement('canvas');
        glowCanvas.width = 128;
        glowCanvas.height = 128;
        const ctx = glowCanvas.getContext('2d');
        const radialGradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);

        radialGradient.addColorStop(0, 'rgba(255, 200, 0, 1)');
        radialGradient.addColorStop(0.3, 'rgba(255, 100, 0, 0.6)');
        radialGradient.addColorStop(1, 'rgba(255, 0, 0, 0)');

        ctx.fillStyle = radialGradient;
        ctx.fillRect(0, 0, 128, 128);

        this.materials.glow = new THREE.SpriteMaterial({
            map: new THREE.CanvasTexture(glowCanvas),
            blending: THREE.AdditiveBlending,
            depthWrite: false
        });

        this.entities = [];
        this.networkLinks = [];
        this.textPool = [];
        this.travelingWaves = [];

        this.buildEnvironment();
        this.buildEntities();
    }

    buildEnvironment() {
        const environmentGroup = new THREE.Group();
        this.scene.add(environmentGroup);

        const rigBase = new THREE.Mesh(new THREE.BoxGeometry(16, 0.5, 8), this.materials.base);
        rigBase.position.y = -1;
        rigBase.receiveShadow = true;
        environmentGroup.add(rigBase);

        const pillarGeometry = new THREE.CylinderGeometry(0.2, 0.2, CONFIG.PIVOT_Y + 1.5);
        const coordinates = [[-7, -CONFIG.SPREAD], [7, -CONFIG.SPREAD], [-7, CONFIG.SPREAD], [7, CONFIG.SPREAD]];

        coordinates.forEach(pos => {
            const pillar = new THREE.Mesh(pillarGeometry, this.materials.base);
            pillar.position.set(pos[0], CONFIG.PIVOT_Y / 2 - 0.25, pos[1]);
            pillar.castShadow = pillar.receiveShadow = true;
            environmentGroup.add(pillar);
        });

        const supportBarGeometry = new THREE.CylinderGeometry(0.2, 0.2, 14.5).rotateZ(Math.PI / 2);
        const frontBar = new THREE.Mesh(supportBarGeometry, this.materials.base);
        frontBar.position.set(0, CONFIG.PIVOT_Y, -CONFIG.SPREAD);

        const backBar = new THREE.Mesh(supportBarGeometry, this.materials.base);
        backBar.position.set(0, CONFIG.PIVOT_Y, CONFIG.SPREAD);

        environmentGroup.add(frontBar, backBar);
    }

    buildEntities() {
        const sphereGeometry = new THREE.SphereGeometry(CONFIG.R, 64, 64);
        const barGeometry = new THREE.BoxGeometry(0.4, 1, 0.4);
        barGeometry.translate(0, 0.5, 0);

        this.physics.balls.forEach((ball, i) => {
            let entity = {
                meshReal: new THREE.Mesh(sphereGeometry, this.materials.real),
                meshEnergy: new THREE.Mesh(sphereGeometry, this.materials.energy.clone()),
                meshForce: new THREE.Mesh(sphereGeometry, this.materials.force.clone()),
                interact: new THREE.Mesh(sphereGeometry, new THREE.MeshBasicMaterial({ visible: false })),
                keBar: new THREE.Mesh(barGeometry, this.materials.ke),
                peBar: new THREE.Mesh(barGeometry, this.materials.pe),
                arrVel: new THREE.ArrowHelper(new THREE.Vector3(1, 0, 0), new THREE.Vector3(), 1, 0x00e676, 0.4, 0.2),
                arrMom: new THREE.ArrowHelper(new THREE.Vector3(1, 0, 0), new THREE.Vector3(), 1, 0xb055ff, 0.5, 0.25),
                arrGrav: new THREE.ArrowHelper(new THREE.Vector3(0, -1, 0), new THREE.Vector3(), 1, 0xffbb00, 0.4, 0.2),
                arrTens: new THREE.ArrowHelper(new THREE.Vector3(0, 1, 0), new THREE.Vector3(), 1, 0x00ccff, 0.4, 0.2),
                glow: new THREE.Sprite(this.materials.glow.clone()),
                selRing: new THREE.Mesh(new THREE.RingGeometry(CONFIG.R * 1.1, CONFIG.R * 1.2, 32), new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide })),
                strings: []
            };

            entity.meshReal.castShadow = entity.meshReal.receiveShadow = true;
            entity.meshReal.layers.set(LAYERS.REAL);
            entity.meshEnergy.layers.set(LAYERS.ENERGY);
            entity.meshForce.layers.set(LAYERS.FORCES);

            entity.keBar.layers.set(LAYERS.ENERGY);
            entity.peBar.layers.set(LAYERS.ENERGY);

            entity.arrVel.layers.set(LAYERS.FORCES);
            entity.arrGrav.layers.set(LAYERS.FORCES);
            entity.arrTens.layers.set(LAYERS.FORCES);
            entity.arrMom.layers.set(LAYERS.FORCES);
            entity.arrMom.layers.enable(LAYERS.DEBUG);

            entity.glow.layers.set(LAYERS.FORCES);
            entity.glow.layers.enable(LAYERS.ENERGY);
            entity.glow.scale.set(4, 4, 1);
            entity.selRing.layers.enableAll();

            [entity.arrVel, entity.arrMom, entity.arrGrav, entity.arrTens].forEach(arrow => {
                arrow.line.material.depthTest = false;
                arrow.cone.material.depthTest = false;
            });

            const createStringLine = (hexColor) => {
                const geometry = new THREE.BufferGeometry();
                geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
                return new THREE.Line(geometry, new THREE.LineBasicMaterial({
                    color: hexColor,
                    transparent: true,
                    opacity: hexColor === 0x888888 ? 0.5 : 1
                }));
            };

            const stringReal1 = createStringLine(0x888888); stringReal1.layers.set(LAYERS.REAL);
            const stringReal2 = createStringLine(0x888888); stringReal2.layers.set(LAYERS.REAL);
            const stringSim1 = createStringLine(0x555555); stringSim1.layers.set(LAYERS.ENERGY); stringSim1.layers.enable(LAYERS.FORCES); stringSim1.layers.enable(LAYERS.DEBUG);
            const stringSim2 = createStringLine(0x555555); stringSim2.layers.set(LAYERS.ENERGY); stringSim2.layers.enable(LAYERS.FORCES); stringSim2.layers.enable(LAYERS.DEBUG);
            entity.strings = [[stringReal1, stringSim1], [stringReal2, stringSim2]];

            this.scene.add(
                entity.meshReal, entity.meshEnergy, entity.meshForce, entity.interact,
                entity.keBar, entity.peBar, entity.arrVel, entity.arrMom, entity.arrGrav,
                entity.arrTens, entity.glow, entity.selRing, stringReal1, stringReal2, stringSim1, stringSim2
            );
            this.entities.push(entity);

            if (i > 0) {
                const linkGeometry = new THREE.CylinderGeometry(0.1, 0.1, 1, 8).rotateX(Math.PI / 2);
                const networkLinkMesh = new THREE.Mesh(linkGeometry, new THREE.MeshBasicMaterial({ color: 0xffaa00, transparent: true, opacity: 0.15 }));
                networkLinkMesh.layers.set(LAYERS.FORCES);
                networkLinkMesh.layers.enable(LAYERS.ENERGY);
                networkLinkMesh.layers.enable(LAYERS.DEBUG);

                this.scene.add(networkLinkMesh);
                this.networkLinks.push({ mesh: networkLinkMesh, intensity: 0 });
            }
        });
    }

    createMultiLineLabel(lines, colorStr) {
        const dynamicCanvas = document.createElement('canvas');
        dynamicCanvas.width = 300;
        dynamicCanvas.height = 140;
        const ctx = dynamicCanvas.getContext('2d');

        ctx.fillStyle = 'rgba(10,10,15,0.85)';
        ctx.roundRect(0, 0, 300, 140, 12);
        ctx.fill();
        ctx.strokeStyle = colorStr;
        ctx.lineWidth = 4;
        ctx.strokeRect(0, 0, 300, 140);

        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        lines.forEach((line, i) => {
            ctx.font = i === 0 ? 'bold 24px monospace' : '18px monospace';
            ctx.fillStyle = i === 0 ? '#fff' : '#ccc';
            ctx.fillText(line, 150, 30 + i * 30);
        });

        const texture = new THREE.CanvasTexture(dynamicCanvas);
        const material = new THREE.SpriteMaterial({ map: texture, depthTest: false, transparent: true });
        const spriteLabel = new THREE.Sprite(material);

        spriteLabel.scale.set(4.5, 2.1, 1);
        spriteLabel.layers.set(LAYERS.DEBUG);
        this.scene.add(spriteLabel);
        return spriteLabel;
    }

spawnDebugInfo(event) {
        const textLines = [
            `J = ${event.impulse.toFixed(2)} N·s`,
            `v_in: ${event.v1_in.toFixed(2)} m/s`,
            `Δp: ${(event.impulse).toFixed(2)} kg·m/s`
        ];

        const labelNode = this.createMultiLineLabel(textLines, "#ff00ff");
        labelNode.position.copy(event.pos);
        labelNode.position.y += 2.0;
        labelNode.position.z += 1.5;

        const contactPointMesh = new THREE.Mesh(new THREE.SphereGeometry(0.15), new THREE.MeshBasicMaterial({ color: 0xff0000, depthTest: false }));
        contactPointMesh.position.copy(event.pos);
        contactPointMesh.layers.set(LAYERS.DEBUG);
        this.scene.add(contactPointMesh);

        // تم إزالة الأسهم البنفسجية (directionalArrow) من هنا

        this.textPool.push({ label: labelNode, cp: contactPointMesh, life: 1.5 });

        this.travelingWaves.push({
            xPos: event.pos.x,
            dir: event.dir,
            energy: event.impulse
        });
    }

    update(dt) {
        // Visualizer strictly handles rendering, no audio triggers here
        this.physics.collisionEvents.forEach(event => {
            this.spawnDebugInfo(event);
            if (window.uiManager) window.uiManager.triggerEducationalOverlay(event);
        });

        const maximumCalculatedPE = CONFIG.MASS * CONFIG.GRAVITY * (CONFIG.L - CONFIG.L * Math.cos(Math.PI / 4));

        this.physics.balls.forEach((ball, i) => {
            const entity = this.entities[i];
            const px = ball.pos.x, py = ball.pos.y, pz = ball.pos.z;
            const velocity = ball.omega * CONFIG.L;
            const absoluteVelocity = Math.abs(velocity);

            entity.interact.position.set(px, py, pz);
            entity.meshReal.position.set(px, py, pz);
            entity.meshEnergy.position.set(px, py, pz);
            entity.meshForce.position.set(px, py, pz);

            entity.strings.forEach((stringGroup, side) => {
                const offsetZ = side === 0 ? -CONFIG.SPREAD : CONFIG.SPREAD;
                stringGroup.forEach(line => {
                    const positions = line.geometry.attributes.position.array;
                    positions[0] = ball.pivotX; positions[1] = CONFIG.PIVOT_Y; positions[2] = offsetZ;
                    positions[3] = px; positions[4] = py; positions[5] = pz;
                    line.geometry.attributes.position.needsUpdate = true;
                });
            });

            entity.selRing.position.set(px, py, pz + CONFIG.R * 1.1);
            entity.selRing.visible = (i === STATE.selectedId);

            entity.meshEnergy.material.color.lerpColors(new THREE.Color(0x2244ff), new THREE.Color(0xff2222), Math.min(1, ball.ke / maximumCalculatedPE));

            if (STATE.optBars) {
                const scalarFactor = 0.1;
                entity.peBar.scale.y = Math.max(0.01, ball.pe * scalarFactor);
                entity.peBar.position.set(px, py + CONFIG.R + 0.2, pz);

                entity.keBar.scale.y = Math.max(0.01, ball.ke * scalarFactor);
                entity.keBar.position.set(px, py + CONFIG.R + 0.2 + (ball.pe * scalarFactor), pz);
                entity.peBar.visible = entity.keBar.visible = true;
            } else {
                entity.peBar.visible = entity.keBar.visible = false;
            }

            const headingDirection = Math.sign(ball.omega) || 1;
            const forwardVector = new THREE.Vector3(Math.cos(ball.theta) * headingDirection, Math.sin(ball.theta) * headingDirection, 0);

            if (STATE.optVel) {
                entity.arrVel.setDirection(forwardVector);
                entity.arrVel.setLength(Math.max(0.01, absoluteVelocity * 0.4), absoluteVelocity > 0.1 ? 0.3 : 0, absoluteVelocity > 0.1 ? 0.2 : 0);
                entity.arrVel.position.set(px, py, pz);
                entity.arrVel.visible = true;
            } else {
                entity.arrVel.visible = false;
            }

            if (STATE.optMom) {
                const momentumMagnitude = CONFIG.MASS * absoluteVelocity;
                entity.arrMom.setDirection(forwardVector);
                entity.arrMom.setLength(Math.max(0.01, momentumMagnitude * 0.5), momentumMagnitude > 0.1 ? 0.4 : 0, momentumMagnitude > 0.1 ? 0.25 : 0);
                entity.arrMom.position.set(px, py - 0.2, pz + 0.2);
                entity.arrMom.visible = true;
            } else {
                entity.arrMom.visible = false;
            }

            if (STATE.optForce) {
                entity.arrGrav.setDirection(new THREE.Vector3(0, -1, 0));
                entity.arrGrav.setLength(CONFIG.GRAVITY * 0.15, 0.3, 0.2);
                entity.arrGrav.position.set(px, py, pz);

                const tensionMagnitude = CONFIG.MASS * CONFIG.GRAVITY * Math.cos(ball.theta) + CONFIG.MASS * absoluteVelocity * absoluteVelocity / CONFIG.L;
                const distPivotX = ball.pivotX - px;
                const distPivotY = CONFIG.PIVOT_Y - py;
                const vectorHypot = Math.sqrt(distPivotX * distPivotX + distPivotY * distPivotY);

                entity.arrTens.setDirection(new THREE.Vector3(distPivotX / vectorHypot, distPivotY / vectorHypot, 0));
                entity.arrTens.setLength(tensionMagnitude * 0.15, 0.3, 0.2);
                entity.arrTens.position.set(px, py, pz);
                entity.arrGrav.visible = entity.arrTens.visible = true;
            } else {
                entity.arrGrav.visible = entity.arrTens.visible = false;
            }

            entity.meshForce.material.opacity = 0.2 + 0.8 * Math.min(1, absoluteVelocity / 1.5);
            entity.glow.visible = false;
        });

        this.networkLinks.forEach(link => link.intensity = 0);

        for (let i = this.travelingWaves.length - 1; i >= 0; i--) {
            let wave = this.travelingWaves[i];
            wave.xPos += wave.dir * CONFIG.WAVE_SPEED * dt;

            if (wave.xPos > this.physics.balls[CONFIG.N - 1].pivotX + CONFIG.D || wave.xPos < this.physics.balls[0].pivotX - CONFIG.D) {
                this.travelingWaves.splice(i, 1);
                continue;
            }

            this.physics.balls.forEach((ball, idx) => {
                const distanceDelta = Math.abs(ball.pos.x - wave.xPos);
                if (distanceDelta < CONFIG.R * 1.5 && STATE.optNet) {
                    const targetEntity = this.entities[idx];
                    targetEntity.glow.position.copy(ball.pos);
                    targetEntity.glow.material.opacity = (1.0 - (distanceDelta / (CONFIG.R * 1.5))) * Math.min(1, wave.energy);
                    targetEntity.glow.visible = true;
                }
            });

            this.networkLinks.forEach((link, idx) => {
                const b1 = this.physics.balls[idx];
                const b2 = this.physics.balls[idx + 1];
                const midpointX = (b1.pos.x + b2.pos.x) / 2;
                const distanceDelta = Math.abs(midpointX - wave.xPos);

                if (distanceDelta < CONFIG.D) {
                    link.intensity = Math.max(link.intensity, 1.0 - (distanceDelta / CONFIG.D));
                }
            });
        }

        this.networkLinks.forEach((link, i) => {
            const b1 = this.physics.balls[i];
            const b2 = this.physics.balls[i + 1];
            const currentDistance = b1.pos.distanceTo(b2.pos);

            link.mesh.position.copy(b1.pos).lerp(b2.pos, 0.5);
            link.mesh.lookAt(b2.pos);

            if (STATE.optNet) {
                link.mesh.scale.set(1 + link.intensity * 3, 1 + link.intensity * 3, currentDistance);
                link.mesh.material.opacity = 0.1 + link.intensity * 0.8;
                link.mesh.visible = true;
            } else {
                link.mesh.visible = false;
            }
        });

        for (let i = this.textPool.length - 1; i >= 0; i--) {
            let item = this.textPool[i];
            item.life -= dt;
            item.label.position.y += dt * 0.5;
            item.label.material.opacity = item.life;
            item.cp.material.opacity = item.life;

            if (item.life <= 0) {
                this.scene.remove(item.label, item.cp, item.arr);
                item.label.material.map.dispose();
                item.label.material.dispose();
                item.cp.material.dispose();
                item.cp.geometry.dispose();
                this.textPool.splice(i, 1);
            }
        }
    }
}

// ==========================================================================
// 5. UIManager Class - Handle User Input, Panel Interactions & Analytics Graphs
// ==========================================================================
class UIManager {
    constructor(physics) {
        this.physics = physics;
        this.history = [];
        this.MAX_HIST = 150;
        this.lastDOMUpdate = 0;
        this.lastEduTime = 0;

        this.dom = {
            id: document.getElementById('dp-id'),
            theta: document.getElementById('dp-theta'),
            omega: document.getElementById('dp-omega'),
            vel: document.getElementById('dp-vel'),
            mom: document.getElementById('dp-mom'),
            sKE: document.getElementById('dp-sys-ke'),
            sPE: document.getElementById('dp-sys-pe'),
            sTE: document.getElementById('dp-sys-total'),
            sDev: document.getElementById('dp-sys-dev'),
            devCont: document.getElementById('dev-container'),
            canvas: document.getElementById('energy-canvas'),
            ctx: document.getElementById('energy-canvas').getContext('2d'),
            gbId: document.getElementById('gb-id'),
            eduOverlay: document.getElementById('edu-overlay'),
            hint: document.getElementById('onboarding-hint')
        };

        this.bindEvents();
        this.setDefaultLegend();
    }

    bindEvents() {
        const legendDatabase = {
            realistic: { t: "الوضع الواقعي", c: "عرض واقعي يوضح التفاعل المادي البحت. التراكبات التحليلية معطلة." },
            energy: { t: "الديناميكا الحرارية", c: "<div class='legend-item'><div class='color-box' style='background:var(--ke-color);'></div>عمود الطاقة الحركية</div><div class='legend-item'><div class='color-box' style='background:var(--pe-color);'></div>عمود طاقة الوضع</div>" },
            forces: { t: "الكينماتيكا والشبكة", c: "<div class='legend-item'><div class='color-box' style='background:#00e676;'></div>متجه السرعة</div><div class='legend-item'><div class='color-box' style='background:#b055ff;'></div>الزخم (p=mv)</div><div class='legend-item'><div class='color-box' style='background:#ffaa00;'></div>موجة صوتية متتابعة</div>" },
            debug: { t: "تحليل علمي", c: "قراءة رقمية متقدمة لقيم الدفع (J) وحالات الزخم قبل وبعد التصادم. يعرض نقاط التلامس والمتجهات العمودية." },
            split: { t: "شاشة المختبر المقسومة", c: "عرض مزدوج: عرض واقعي (يمين) متزامن مع التراكب التحليلي (يسار)." }
        };

        document.querySelectorAll('.tab-btn').forEach(btn => {
            btn.addEventListener('click', event => {
                document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
                event.target.classList.add('active');

                const modeStr = event.target.getAttribute('data-mode');
                STATE.mode = MODES[modeStr.toUpperCase()];

                document.getElementById('legend-title').innerText = legendDatabase[modeStr].t;
                document.getElementById('legend-content').innerHTML = legendDatabase[modeStr].c;

                const isSplit = STATE.mode === MODES.SPLIT;
                document.getElementById('split-divider').style.display = isSplit ? 'block' : 'none';
                document.getElementById('label-left').style.display = isSplit ? 'block' : 'none';
                document.getElementById('label-right').style.display = isSplit ? 'block' : 'none';
            });
        });

        const assignToggleListener = (elementId, stateProperty) => {
            document.getElementById(elementId).addEventListener('change', event => {
                STATE[stateProperty] = event.target.checked;
            });
        };

        assignToggleListener('tog-vel', 'optVel');
        assignToggleListener('tog-mom', 'optMom');
        assignToggleListener('tog-force', 'optForce');
        assignToggleListener('tog-bars', 'optBars');
        assignToggleListener('tog-net', 'optNet');

        document.getElementById('sel-physics-mode').addEventListener('change', event => {
            STATE.optConserve = (event.target.value === 'stabilized');
            this.triggerEducationalOverlay(null, STATE.optConserve ? "الوضع المستقر: تصحيح الطاقة الخوارزمي مُفعَّل" : "وضع الفيزياء البحتة: الانحراف الطبيعي والتخميد مُفعَّل");
        });

        document.getElementById('gb-system').onclick = (event) => {
            STATE.graphMode = 'system';
            event.currentTarget.classList.add('active');
            document.getElementById('gb-ball').classList.remove('active');
        };

        document.getElementById('gb-ball').onclick = (event) => {
            STATE.graphMode = 'ball';
            event.currentTarget.classList.add('active');
            document.getElementById('gb-system').classList.remove('active');
        };

        const btnPlay = document.getElementById('btn-play');
        btnPlay.onclick = () => {
            if (window.audioEngine) window.audioEngine.resume(); 
            STATE.paused = !STATE.paused;
            btnPlay.innerText = STATE.paused ? '▶ تشغيل' : '⏸ إيقاف مؤقت';
            btnPlay.classList.toggle('active', STATE.paused);
        };

        document.getElementById('btn-step').onclick = () => {
            if (window.audioEngine) window.audioEngine.resume();
            STATE.paused = true;
            STATE.stepRequested = true;
            btnPlay.innerText = '▶ تشغيل';
            btnPlay.classList.add('active');
        };

        document.getElementById('sel-speed').onchange = event => STATE.timeScale = parseFloat(event.target.value);
    }

    setDefaultLegend() {
        document.getElementById('legend-title').innerText = "الوضع الواقعي";
        document.getElementById('legend-content').innerHTML = "عرض واقعي يوضح التفاعل المادي البحت. التراكبات التحليلية معطلة.";
    }

    triggerEducationalOverlay(event, customText = null) {
        const timestamp = performance.now();
        if (timestamp - this.lastEduTime < 2500 && !customText) return;

        let targetMessage = customText;
        if (!targetMessage && event && event.impulse > 0.5) {
            const academicPhrases = [
                "تصادم مرن: ينتقل الزخم (p = mv) بشكل مثالي.",
                "تنتقل الطاقة بالتتابع عبر موجات صوتية داخل الكرات الثابتة.",
                "قانون الحفظ: الطاقة الميكانيكية الكلية تظل ثابتة بعد التصادم."
            ];
            targetMessage = academicPhrases[Math.floor(Math.random() * academicPhrases.length)];
        }

        if (targetMessage) {
            this.dom.eduOverlay.innerText = targetMessage;
            this.dom.eduOverlay.style.opacity = 1;
            this.lastEduTime = timestamp;
            setTimeout(() => { this.dom.eduOverlay.style.opacity = 0; }, 3500);
        }
    }

    hideHint() {
        if (this.dom.hint.style.display !== 'none') {
            this.dom.hint.style.display = 'none';
        }
    }

    recordHistory() {
        if (STATE.paused && !STATE.stepRequested) return;

        const runtimeSnapshot = {
            t: performance.now(),
            sysTE: STATE.sysTotal,
            sysPE: STATE.sysPE,
            sysKE: STATE.sysKE,
            collision: this.physics.collisionEvents.length > 0,
            balls: this.physics.balls.map(ball => ({ ke: ball.ke, pe: ball.pe }))
        };

        this.history.push(runtimeSnapshot);
        if (this.history.length > this.MAX_HIST) this.history.shift();
    }

    drawGraph() {
        const canvasElement = this.dom.canvas;
        const ctx = this.dom.ctx;
        const width = canvasElement.clientWidth;
        const height = canvasElement.clientHeight;

        if (canvasElement.width !== width) {
            canvasElement.width = width;
            canvasElement.height = height;
        }

        ctx.clearRect(0, 0, width, height);
        if (this.history.length === 0) return;

        const dynamicMaxEnergy = Math.max(STATE.baselineEnergy * 1.2, 5);
        const stepX = width / this.MAX_HIST;

        this.history.forEach((data, i) => {
            if (data.collision) {
                const drawX = i * stepX;
                ctx.beginPath();
                ctx.moveTo(drawX, 0);
                ctx.lineTo(drawX, height);
                ctx.stroke();
            }
        });

        const traceDataLine = (valueExtractionFn, colorHexStr) => {
            ctx.beginPath();
            ctx.strokeStyle = colorHexStr;
            ctx.lineWidth = 2;
            ctx.lineJoin = 'round';

            this.history.forEach((data, i) => {
                const targetValue = valueExtractionFn(data);
                const coordinateX = i * stepX;
                const coordinateY = height - (targetValue / dynamicMaxEnergy) * height;

                if (i === 0) ctx.moveTo(coordinateX, coordinateY);
                else ctx.lineTo(coordinateX, coordinateY);
            });
            ctx.stroke();
        };

        if (STATE.graphMode === 'system') {
            traceDataLine(snapshot => snapshot.sysTE, '#00e676');
            traceDataLine(snapshot => snapshot.sysPE, '#3399ff');
            traceDataLine(snapshot => snapshot.sysKE, '#ff3366');
        } else {
            const ballIndexId = STATE.selectedId;
            traceDataLine(snapshot => snapshot.balls[ballIndexId].pe + snapshot.balls[ballIndexId].ke, '#00e676');
            traceDataLine(snapshot => snapshot.balls[ballIndexId].pe, '#3399ff');
            traceDataLine(snapshot => snapshot.balls[ballIndexId].ke, '#ff3366');
        }
    }

    updateDOM(currentTime) {
        this.recordHistory();
        this.drawGraph();

        if (currentTime - this.lastDOMUpdate < 66) return;
        this.lastDOMUpdate = currentTime;

        const targetBall = this.physics.balls[STATE.selectedId];
        const linearVelocity = targetBall.omega * CONFIG.L;
        const linearMomentum = CONFIG.MASS * linearVelocity;

        this.dom.id.innerText = targetBall.id;
        this.dom.gbId.innerText = targetBall.id;
        this.dom.theta.innerText = (targetBall.theta * 180 / Math.PI).toFixed(3) + '°';
        this.dom.omega.innerText = targetBall.omega.toFixed(3) + ' rad/s';
        this.dom.vel.innerText = Math.abs(linearVelocity).toFixed(3) + ' m/s';
        this.dom.mom.innerText = Math.abs(linearMomentum).toFixed(3) + ' kg·m/s';

        this.dom.sKE.innerText = STATE.sysKE.toFixed(3) + ' J';
        this.dom.sPE.innerText = STATE.sysPE.toFixed(3) + ' J';
        this.dom.sTE.innerText = STATE.sysTotal.toFixed(3) + ' J';

        if (!STATE.optConserve) {
            this.dom.devCont.style.display = 'flex';
            const errorMargin = STATE.energyError;

            this.dom.sDev.innerText = (errorMargin > 0 ? '+' : '') + errorMargin.toFixed(4) + ' %';
            this.dom.sDev.className = 'data-value ' + (Math.abs(errorMargin) > 0.05 ? (Math.abs(errorMargin) > 0.5 ? 'error-value' : 'warn-value') : 'exact-match');
        } else {
            this.dom.devCont.style.display = 'none';
        }
    }
}

// ==========================================================================
// 6. App Main Orchestrator
// ==========================================================================
class App {
    constructor() {
        // --- تهيئة محرك الصوت التوليدي أولاً ---
        this.audio = new AudioEngine();
        window.audioEngine = this.audio;

        // --- ربط محرك الصوت بمحرك الفيزياء مباشرة ---
        this.physics = new PhysicsEngine(this.audio);
        this.renderer = new RenderEngine();
        this.visuals = new Visualizer(this.renderer, this.physics);
        window.uiManager = this.ui = new UIManager(this.physics);
        
        this.raycaster = new THREE.Raycaster();
        this.mouse = new THREE.Vector2();
        this.dragPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);

        this.bindInput();
        this.applyPreset(1);

        this.lastTime = performance.now();
        this.executeLoop();
    }

    applyPreset(count) {
        this.physics.balls.forEach(ball => {
            ball.theta = 0;
            ball.omega = 0;
        });

        for (let i = 0; i < count; i++) {
            this.physics.balls[i].theta = -Math.PI / 4;
        }

        this.ui.history = [];
        this.physics.calculateEnergy();
        STATE.baselineEnergy = STATE.sysTotal;
    }

    bindInput() {
        const updateRaycastIntersections = (event) => {
            let clientX = event.clientX;
            let clientY = event.clientY;

            if (event.touches && event.touches.length > 0) {
                clientX = event.touches[0].clientX;
                clientY = event.touches[0].clientY;
            }

            this.mouse.x = (clientX / window.innerWidth) * 2 - 1;
            this.mouse.y = -(clientY / window.innerHeight) * 2 + 1;
            this.raycaster.setFromCamera(this.mouse, this.renderer.camera);

            return this.raycaster.intersectObjects(this.visuals.entities.map(entity => entity.interact));
        };

        this.renderer.renderer.domElement.addEventListener('pointerdown', event => {
            if (window.audioEngine) window.audioEngine.resume(); // Awaken AudioContext on true interaction

            const intersectedHits = updateRaycastIntersections(event);

            if (intersectedHits.length > 0) {
                STATE.selectedId = this.visuals.entities.findIndex(entity => entity.interact === intersectedHits[0].object);
                STATE.isDragging = true;
                this.renderer.controls.enabled = false;
                this.ui.hideHint();

                const elements = document.querySelectorAll('.data-item');
                elements.forEach(el => el.classList.add('highlight'));
                setTimeout(() => elements.forEach(el => el.classList.remove('highlight')), 300);
            }
        });

        this.renderer.renderer.domElement.addEventListener('pointermove', event => {
            if (!STATE.isDragging) return;
            updateRaycastIntersections(event);

            const intersectionPlaneVector = new THREE.Vector3();
            this.raycaster.ray.intersectPlane(this.dragPlane, intersectionPlaneVector);

            if (intersectionPlaneVector) {
                const targetBall = this.physics.balls[STATE.selectedId];
                let mappedAngle = Math.atan2(intersectionPlaneVector.x - targetBall.pivotX, CONFIG.PIVOT_Y - intersectionPlaneVector.y);

                targetBall.theta = Math.max(-Math.PI * 0.45, Math.min(Math.PI * 0.45, mappedAngle));
                targetBall.omega = 0;
                this.physics.calculateEnergy();
            }
        });

        window.addEventListener('pointerup', () => {
            if (STATE.isDragging) {
                this.physics.calculateEnergy();
                STATE.baselineEnergy = STATE.sysTotal;
            }
            STATE.isDragging = false;
            this.renderer.controls.enabled = true;
        });

        document.getElementById('btn-reset').onclick = () => { if (window.audioEngine) window.audioEngine.resume(); this.applyPreset(0); };
        document.getElementById('btn-demo1').onclick = () => { if (window.audioEngine) window.audioEngine.resume(); this.applyPreset(1); };
        document.getElementById('btn-demo2').onclick = () => { if (window.audioEngine) window.audioEngine.resume(); this.applyPreset(2); };
        document.getElementById('btn-demo3').onclick = () => { if (window.audioEngine) window.audioEngine.resume(); this.applyPreset(3); };
    }

    executeLoop() {
        requestAnimationFrame(() => this.executeLoop());

        const currentTimestamp = performance.now();
        const deltaTime = Math.min((currentTimestamp - this.lastTime) / 1000, 0.05);
        this.lastTime = currentTimestamp;

        this.physics.step(1.0 / 60.0);
        this.visuals.update(deltaTime * STATE.timeScale);
        this.ui.updateDOM(currentTimestamp);

        this.renderer.controls.update();
        this.renderer.render();
    }
}

const app = new App();