import { AllocatorCharacterArray, Character, CharacterAllocator, CharacterMeta } from "./character";
import { dino_layout, stone_layout, themes, cloud_layout, pit_layout, bird_layout, cactus_layout, retry_layout, star_layout } from "./layouts";
import { applyVelocityToPosition, isCollided, Position, Velocity } from "./physics";
import { initBtScaleControl } from "./btScaleControl";
import { keepScreenAwake } from "./wakeLock";

const canvas = document.getElementById("board");
const canvas_ctx = canvas.getContext('2d');

const CELL_SIZE = 2;
const ROWS = 300; // height of the playfield
let COLUMNS = 1000;
const FLOOR_VELOCITY = new Velocity(0, -7);
let CACTUS_MIN_GAP = 20;

if (screen.width < COLUMNS) {
    COLUMNS = screen.width;
    FLOOR_VELOCITY.add(new Velocity(0, 2));
    CACTUS_MIN_GAP = 50;
}

// The canvas fills the whole window: COLUMNS wide and as tall as the window's aspect ratio needs.
// The playfield keeps its ROWS height; the extra height becomes sky above it and ground below it,
// so the game only gets bigger and plays exactly the same.
let playfield_top = 0;
let canvas_fit_pending = false;

function fit_canvas_to_window() {
    canvas_fit_pending = false;
    canvas.width = COLUMNS;
    canvas.height = Math.max(ROWS, Math.round(COLUMNS * window.innerHeight / window.innerWidth));
    playfield_top = Math.round((canvas.height - ROWS) * 0.75);

    // Crisp pixels when scaled up; smooth scaling when shrunk, so the thin road line can't vanish
    const scale = Math.min(window.innerWidth / canvas.width, window.innerHeight / canvas.height);
    canvas.style.imageRendering = scale >= 1 ? 'pixelated' : 'auto';
}

// Resizing clears the canvas, so it is refitted at the start of the next frame
window.addEventListener('resize', () => {
    canvas_fit_pending = true;
});

const DINO_INITIAL_TRUST = new Velocity(-11, 0);
// Slightly weaker than the first jump so a double jump from the apex still stays on screen
const DINO_DOUBLE_JUMP_TRUST = new Velocity(-10, 0);
const DINO_MAX_JUMPS = 2;
const ENVIRONMENT_GRAVITY = new Velocity(-0.6, 0);
const DINO_FLOOR_INITIAL_POSITION = new Position(200, 10);
let dino_current_trust = new Velocity(0, 0);
let dino_jumps_used = 0;
let game_over = null;
let is_first_time = true;
let game_score = null;
let game_score_step = 0;
let game_hi_score = null;
let step_velocity = new Velocity(0, -0.1);
let cumulative_velocity = null;
let current_theme = null;

let harmless_characters_pool = null;
let harmfull_characters_pool = null;

let harmless_character_allocator = [
    new CharacterAllocator(
        new AllocatorCharacterArray()
            .add_character(new CharacterMeta([stone_layout.large], 0, new Position(240, COLUMNS), FLOOR_VELOCITY), 0.9)
            .add_character(new CharacterMeta([stone_layout.medium], 0, new Position(243, COLUMNS), FLOOR_VELOCITY), 0.75)
            .add_character(new CharacterMeta([stone_layout.small], 0, new Position(241, COLUMNS), FLOOR_VELOCITY), 0.6)
        , 2, 0
    ),
    new CharacterAllocator(
        new AllocatorCharacterArray()
            .add_character(new CharacterMeta([cloud_layout], 0, new Position(100, COLUMNS), new Velocity(0, -1)), 0.9)
            .add_character(new CharacterMeta([cloud_layout], 0, new Position(135, COLUMNS), new Velocity(0, -1)), 0.85)
            .add_character(new CharacterMeta([cloud_layout], 0, new Position(150, COLUMNS), new Velocity(0, -1)), 0.8)
        , 350, 300
    ),
    new CharacterAllocator(
        new AllocatorCharacterArray()
            .add_character(new CharacterMeta([star_layout.small_s1], 0, new Position(90, COLUMNS), new Velocity(0, -0.3)), 0.9)
            .add_character(new CharacterMeta([star_layout.small_s2], 0, new Position(125, COLUMNS), new Velocity(0, -0.3)), 0.85)
            .add_character(new CharacterMeta([star_layout.small_s1], 0, new Position(140, COLUMNS), new Velocity(0, -0.3)), 0.8)
        , 350, 250
    ),
    new CharacterAllocator(
        new AllocatorCharacterArray()
            .add_character(new CharacterMeta([pit_layout.large], 0, new Position(223, COLUMNS), FLOOR_VELOCITY), 0.97)
            .add_character(new CharacterMeta([pit_layout.up], 0, new Position(227, COLUMNS), FLOOR_VELOCITY), 0.90)
            .add_character(new CharacterMeta([pit_layout.down], 0, new Position(230, COLUMNS), FLOOR_VELOCITY), 0.85)
        , 100, 50
    )
];

let harmfull_character_allocator = [
    new CharacterAllocator(
        new AllocatorCharacterArray()
            .add_character(new CharacterMeta([cactus_layout.small_d1], 0, new Position(201, COLUMNS), FLOOR_VELOCITY), 0.8)
            .add_character(new CharacterMeta([cactus_layout.small_s1], 0, new Position(201, COLUMNS), FLOOR_VELOCITY), 0.7)
            .add_character(new CharacterMeta([cactus_layout.small_s2], 0, new Position(201, COLUMNS), FLOOR_VELOCITY), 0.6)
            .add_character(new CharacterMeta([cactus_layout.medium_d1], 0, new Position(193, COLUMNS), FLOOR_VELOCITY), 0.5)
            .add_character(new CharacterMeta([cactus_layout.medium_s1], 0, new Position(193, COLUMNS), FLOOR_VELOCITY), 0.4)
            .add_character(new CharacterMeta([cactus_layout.medium_s2], 0, new Position(193, COLUMNS), FLOOR_VELOCITY), 0.3)

        , CACTUS_MIN_GAP, 100
    ),
    new CharacterAllocator(
        new AllocatorCharacterArray()
            .add_character(new CharacterMeta(bird_layout.fly, 0, new Position(170, COLUMNS), FLOOR_VELOCITY.clone().add(new Velocity(0, -1))), 0.98)
            .add_character(new CharacterMeta(bird_layout.fly, 0, new Position(190, COLUMNS), FLOOR_VELOCITY.clone().add(new Velocity(0, -1))), 0.9)
        , 500, 50
    )
]

function initialize() {
    initBtScaleControl();
    current_theme = themes.classic;
    cumulative_velocity = new Velocity(0, 0);
    game_over = false;
    game_score = 0;
    dino_jumps_used = 0;
    dino_current_trust = new Velocity(0, 0);
    game_hi_score = localStorage.getItem("project.github.chrome_dino.high_score") || 0;
    fit_canvas_to_window();

    harmless_characters_pool = [];
    harmfull_characters_pool = [
        new Character(new CharacterMeta(dino_layout.run, 4, DINO_FLOOR_INITIAL_POSITION.clone(), new Velocity(0, 0)))
    ];

    document.ontouchstart = () => {
        if (game_over && (Date.now() - game_over) > 1000) {
            main();
            return;
        }

        if (dino_jumps_used < DINO_MAX_JUMPS) {
            dino_current_trust = (dino_jumps_used == 0 ? DINO_INITIAL_TRUST : DINO_DOUBLE_JUMP_TRUST).clone();
            dino_jumps_used++;
        }
    };
}

// Each layout is drawn cell by cell only once per theme, into its own small canvas. Frames then
// copy that canvas with one drawImage instead of a fillRect per cell: thousands of fillRect calls
// a frame were most of the work of drawing it.
const sprite_cache = new Map(); // layout -> Map(theme -> canvas)

function get_sprite(character_layout) {
    let sprites_by_theme = sprite_cache.get(character_layout);
    if (!sprites_by_theme) {
        sprites_by_theme = new Map();
        sprite_cache.set(character_layout, sprites_by_theme);
    }

    let sprite = sprites_by_theme.get(current_theme);
    if (!sprite) {
        sprite = document.createElement('canvas');
        sprite.width = Math.max(...character_layout.map(row => row.length)) * CELL_SIZE;
        sprite.height = character_layout.length * CELL_SIZE;
        const sprite_ctx = sprite.getContext('2d');
        for (let j = 0; j < character_layout.length; j++) {
            for (let k = 0; k < character_layout[j].length; k++) {
                const color = current_theme.layout[character_layout[j][k]];
                if (color) {
                    sprite_ctx.fillStyle = color;
                    sprite_ctx.fillRect(k * CELL_SIZE, j * CELL_SIZE, CELL_SIZE, CELL_SIZE);
                }
            }
        }
        sprites_by_theme.set(current_theme, sprite);
    }
    return sprite;
}

function paint_layout(character_layout, character_position) {
    // Whole-pixel position: fractional positions blur cell edges into visible stripes when scaled up
    canvas_ctx.drawImage(get_sprite(character_layout), Math.round(character_position[1]), Math.round(character_position[0]));
}

function event_loop() {
    game_score_step += 0.15;

    if (game_score_step > 1) {
        game_score_step -= 1;
        game_score++;
    }

    if (game_score != 0 && game_score % 300 == 0) {
        game_score++;
        if (current_theme.id == 1) {
            current_theme = themes.dark;
        } else {
            current_theme = themes.classic;
        }
    }

    if (canvas_fit_pending) {
        fit_canvas_to_window();
    }

    canvas_ctx.setTransform(1, 0, 0, 1, 0, 0);
    canvas_ctx.clearRect(0, 0, canvas.width, canvas.height);
    canvas_ctx.fillStyle = current_theme.background;
    canvas_ctx.fillRect(0, 0, canvas.width, canvas.height);

    // score card update (top right corner of the screen)
    canvas_ctx.font = "20px Arcade";
    canvas_ctx.fillStyle = current_theme.score_text;
    canvas_ctx.fillText(`H I     ${Math.floor(game_hi_score).toString().padStart(4, '0').split('').join(" ")}     ${game_score.toString().padStart(4, '0').split('').join(" ")}`, canvas.width - 200, 20);

    // Everything below is drawn in playfield coordinates
    canvas_ctx.setTransform(1, 0, 0, 1, 0, playfield_top);
    canvas_ctx.beginPath();

    // Road: one solid 1 px line. It used to be a 0.4 px line drawn once per column (1000 times
    // a frame); all those layers blended into the same solid line.
    canvas_ctx.fillStyle = current_theme.road;
    canvas_ctx.fillRect(0, 232, canvas.width, 1);

    // first time
    if (is_first_time) {
        is_first_time = false;
        paint_layout(dino_layout.stand, harmfull_characters_pool[0].get_position().get());
        game_over = Date.now();

        canvas_ctx.textBaseline = 'middle';
        canvas_ctx.textAlign = 'center';
        canvas_ctx.font = "25px Arcade";
        canvas_ctx.fillStyle = current_theme.info_text;
        canvas_ctx.fillText("J     U     M     P             T     O             S     T     A     R     T", canvas.width / 2, (ROWS / 2) - 50);
        return;
    }

    // characters
    // new characters generate
    [[harmless_character_allocator, harmless_characters_pool], [harmfull_character_allocator, harmfull_characters_pool]].forEach(character_allocator_details => {
        for (let i = 0; i < character_allocator_details[0].length; i++) {
            const ALLOCATOR = character_allocator_details[0][i];
            ALLOCATOR.tick();
            const RANDOM_CHARACTER = ALLOCATOR.get_character();
            if (RANDOM_CHARACTER) {
                RANDOM_CHARACTER.get_velocity().add(cumulative_velocity);
                character_allocator_details[1].push(RANDOM_CHARACTER);
            }
        }
    });

    // increase velocity
    if (game_score % 100 == 0) {
        cumulative_velocity.add(step_velocity);
    }

    // characters display
    [harmless_characters_pool, harmfull_characters_pool].forEach((characters_pool, index) => {

        for (let i = characters_pool.length - 1; i >= 0; i--) {

            // Increase velocity on each cycle
            if ((!(index == 1 && i == 0)) && (game_score % 100 == 0)) {
                characters_pool[i].get_velocity().add(step_velocity);
            }

            characters_pool[i].tick();
            let CHARACTER_LAYOUT = characters_pool[i].get_layout();

            // A special case for dino jump. It's leg should be in standing position while jump
            // Yes, this can be done much better but I am lazy :-)
            if (dino_jumps_used > 0 && index == 1 && i == 0) {
                CHARACTER_LAYOUT = dino_layout.stand;
            }
            // ******

            const CHARACTER_POSITION = characters_pool[i].get_position().get();

            if (CHARACTER_POSITION[1] < -150) {
                characters_pool.splice(i, 1);
                continue;
            }

            paint_layout(CHARACTER_LAYOUT, CHARACTER_POSITION);
        }
    });


    // harmfull characters collision detection
    let dino_character = harmfull_characters_pool[0];
    let dino_current_position = dino_character.get_position();
    let dino_current_layout = dino_character.get_layout();
    for (let i = harmfull_characters_pool.length - 1; i > 0; i--) {
        const HARMFULL_CHARACTER_POSITION = harmfull_characters_pool[i].get_position();
        const HARMFULL_CHARACTER_LAYOUT = harmfull_characters_pool[i].get_layout();
        if (isCollided(dino_current_position.get()[0], dino_current_position.get()[1], dino_current_layout.length, dino_current_layout[0].length, HARMFULL_CHARACTER_POSITION.get()[0], HARMFULL_CHARACTER_POSITION.get()[1], HARMFULL_CHARACTER_LAYOUT.length, HARMFULL_CHARACTER_LAYOUT[0].length)) {
            canvas_ctx.textBaseline = 'middle';
            canvas_ctx.textAlign = 'center';
            canvas_ctx.font = "25px Arcade";
            canvas_ctx.fillStyle = current_theme.info_text;
            canvas_ctx.fillText("G     A     M     E             O     V     E     R", canvas.width / 2, (ROWS / 2) - 50);
            paint_layout(retry_layout, new Position((ROWS / 2) - retry_layout.length, (canvas.width / 2) - retry_layout[0].length).get());
            paint_layout(dino_layout.dead, harmfull_characters_pool[0].get_position().get());
            game_over = Date.now();


            if (localStorage.getItem("project.github.chrome_dino.high_score") < game_score) {
                localStorage.setItem("project.github.chrome_dino.high_score", game_score);
            }

            return;
        }
    }

    // dino jump case
    dino_character.set_position(applyVelocityToPosition(dino_character.get_position(), dino_current_trust));

    if (dino_character.get_position().get()[0] > DINO_FLOOR_INITIAL_POSITION.get()[0]) {
        dino_character.set_position(DINO_FLOOR_INITIAL_POSITION.clone());
        dino_jumps_used = 0;
    }

    dino_current_trust.sub(ENVIRONMENT_GRAVITY);

    requestAnimationFrame(event_loop);
}

function main() {
    initialize();
    event_loop();
}

document.fonts.load('1rem "Arcade"').then(() => {
    main();
});

keepScreenAwake();

// Offline support and installability (PWA)
if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('sw.js').catch((error) => console.error('Service worker registration failed:', error));
    });
}