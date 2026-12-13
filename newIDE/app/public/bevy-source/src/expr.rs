//! Small evaluator for the GDevelop expressions used by events.
//!
//! Supported: numbers, `+ - * / %`, parentheses, variables
//! (`Variable`, `GlobalVariable`), object values (`Player.X()`, `.Y()`,
//! `.Z()`, `.Angle()`, `.Width()`, `.Height()`, `.Depth()`, `.ScaleX()`...),
//! `TimeDelta()`, `TimeFromStart()`, `Time`, `MouseX()`, `MouseY()`,
//! `TouchX()`, `TouchY()`, `Random`, `RandomFloatInRange` and the common
//! math functions. Anything else evaluates to 0 instead of stopping the game.

use crate::game::{format_number, Game, Value};

pub struct Env<'a> {
    pub game: &'a Game,
    /// Object picked by the current event conditions, if any.
    pub object: Option<&'a str>,
    pub mouse: [f64; 2],
}

pub fn eval_number(env: &Env, text: &str) -> f64 {
    let chars: Vec<char> = text.chars().collect();
    let mut parser = Parser {
        env,
        chars,
        pos: 0,
    };
    let value = parser.expression();
    value.unwrap_or(0.0)
}

pub fn eval_text(env: &Env, text: &str) -> String {
    let text = text.trim();
    if text.is_empty() {
        return String::new();
    }
    if let Some(inner) = quoted(text) {
        return inner;
    }
    let parts = split_top_level(text, '+');
    if parts.len() > 1 {
        return parts
            .iter()
            .map(|part| eval_text(env, part))
            .collect::<String>();
    }
    if let Some((name, args)) = call(text) {
        match name.as_str() {
            "VariableString" | "SceneVariableString" => {
                let key = eval_text(env, &args[0]);
                return env
                    .game
                    .get_var("scene", &key)
                    .map(|value| value.text())
                    .unwrap_or_default();
            }
            "GlobalVariableString" => {
                let key = eval_text(env, &args[0]);
                return env
                    .game
                    .get_var("global", &key)
                    .map(|value| value.text())
                    .unwrap_or_default();
            }
            "ToString" | "ObjectToString" => {
                let value = args.first().map(|arg| eval_number(env, arg)).unwrap_or(0.0);
                return format_number(value);
            }
            _ => {}
        }
        if let Some((object, method)) = name.split_once('.') {
            if method == "VariableString" {
                let key = eval_text(env, &args[0]);
                if let Some(index) = picked_index(env, object) {
                    return env.game.instances[index]
                        .variables
                        .get(&key)
                        .map(|value| value.text())
                        .unwrap_or_default();
                }
                return String::new();
            }
        }
    }
    // A bare word is used as written, a number is written as a number.
    let number = eval_number(env, text);
    if number != 0.0 || text == "0" || text == "0.0" {
        format_number(number)
    } else {
        text.to_string()
    }
}

fn quoted(text: &str) -> Option<String> {
    if text.starts_with('"') && text.ends_with('"') && text.len() >= 2 {
        let inner = &text[1..text.len() - 1];
        return Some(inner.replace("\\\"", "\"").replace("\\\\", "\\"));
    }
    None
}

/// Splits a call like `RandomFloatInRange(0, 10)` into its name and arguments.
fn call(text: &str) -> Option<(String, Vec<String>)> {
    if !text.ends_with(')') {
        return None;
    }
    let open = text.find('(')?;
    let name = text[..open].trim().to_string();
    if name.is_empty() {
        return None;
    }
    let inner = &text[open + 1..text.len() - 1];
    let mut args = Vec::new();
    for part in split_top_level(inner, ',') {
        let part = part.trim();
        if !part.is_empty() {
            args.push(part.to_string());
        }
    }
    Some((name, args))
}

/// Splits on a separator, but not inside quotes or parentheses.
fn split_top_level(text: &str, separator: char) -> Vec<String> {
    let mut parts = Vec::new();
    let mut current = String::new();
    let mut depth = 0i32;
    let mut in_quotes = false;
    let mut escaped = false;
    for character in text.chars() {
        if escaped {
            current.push(character);
            escaped = false;
            continue;
        }
        match character {
            '\\' if in_quotes => {
                current.push(character);
                escaped = true;
            }
            '"' => {
                in_quotes = !in_quotes;
                current.push(character);
            }
            '(' if !in_quotes => {
                depth += 1;
                current.push(character);
            }
            ')' if !in_quotes => {
                depth -= 1;
                current.push(character);
            }
            _ if character == separator && depth == 0 && !in_quotes => {
                parts.push(current.trim().to_string());
                current.clear();
            }
            _ => current.push(character),
        }
    }
    parts.push(current.trim().to_string());
    parts
}

fn picked_index(env: &Env, object: &str) -> Option<usize> {
    let name = env.object.filter(|name| *name == object).unwrap_or(object);
    env.game
        .instances
        .iter()
        .position(|instance| instance.alive && instance.object == name)
}

struct Parser<'a, 'b> {
    env: &'b Env<'a>,
    chars: Vec<char>,
    pos: usize,
}

impl<'a, 'b> Parser<'a, 'b> {
    fn expression(&mut self) -> Option<f64> {
        let mut value = self.term()?;
        loop {
            self.skip_spaces();
            match self.peek() {
                Some('+') => {
                    self.pos += 1;
                    value += self.term()?;
                }
                Some('-') => {
                    self.pos += 1;
                    value -= self.term()?;
                }
                _ => return Some(value),
            }
        }
    }

    fn term(&mut self) -> Option<f64> {
        let mut value = self.unary()?;
        loop {
            self.skip_spaces();
            match self.peek() {
                Some('*') => {
                    self.pos += 1;
                    value *= self.unary()?;
                }
                Some('/') => {
                    self.pos += 1;
                    let divisor = self.unary()?;
                    value = if divisor == 0.0 { 0.0 } else { value / divisor };
                }
                Some('%') => {
                    self.pos += 1;
                    let divisor = self.unary()?;
                    value = if divisor == 0.0 { 0.0 } else { value % divisor };
                }
                _ => return Some(value),
            }
        }
    }

    fn unary(&mut self) -> Option<f64> {
        self.skip_spaces();
        if self.peek() == Some('-') {
            self.pos += 1;
            return Some(-self.unary()?);
        }
        if self.peek() == Some('+') {
            self.pos += 1;
            return self.unary();
        }
        self.primary()
    }

    fn primary(&mut self) -> Option<f64> {
        self.skip_spaces();
        let start = self.pos;
        match self.peek()? {
            '(' => {
                self.pos += 1;
                let value = self.expression()?;
                self.skip_spaces();
                if self.peek() == Some(')') {
                    self.pos += 1;
                }
                Some(value)
            }
            '"' => {
                self.pos += 1;
                let mut text = String::new();
                while let Some(character) = self.peek() {
                    self.pos += 1;
                    if character == '"' {
                        break;
                    }
                    text.push(character);
                }
                Some(text.trim().parse().unwrap_or(0.0))
            }
            character if character.is_ascii_digit() || character == '.' => {
                while let Some(character) = self.peek() {
                    if character.is_ascii_digit() {
                        self.pos += 1;
                    } else {
                        break;
                    }
                }
                if self.peek() == Some('.') {
                    self.pos += 1;
                    while let Some(character) = self.peek() {
                        if character.is_ascii_digit() {
                            self.pos += 1;
                        } else {
                            break;
                        }
                    }
                }
                let text: String = self.chars[start..self.pos].iter().collect();
                Some(text.parse().unwrap_or(0.0))
            }
            character if character.is_alphabetic() || character == '_' => {
                while let Some(character) = self.peek() {
                    if character.is_alphanumeric() || character == '_' || character == '.' {
                        self.pos += 1;
                    } else {
                        break;
                    }
                }
                let name: String = self.chars[start..self.pos].iter().collect();
                self.skip_spaces();
                if self.peek() == Some('(') {
                    self.pos += 1;
                    let mut args = Vec::new();
                    let mut current = String::new();
                    let mut depth = 0i32;
                    let mut in_quotes = false;
                    while let Some(character) = self.peek() {
                        self.pos += 1;
                        match character {
                            '"' => {
                                in_quotes = !in_quotes;
                                current.push(character);
                            }
                            '(' if !in_quotes => {
                                depth += 1;
                                current.push(character);
                            }
                            ')' if !in_quotes && depth == 0 => break,
                            ')' if !in_quotes => {
                                depth -= 1;
                                current.push(character);
                            }
                            ',' if !in_quotes && depth == 0 => {
                                args.push(current.trim().to_string());
                                current.clear();
                            }
                            _ => current.push(character),
                        }
                    }
                    args.push(current.trim().to_string());
                    Some(self.eval_call(&name, &args))
                } else {
                    self.eval_name(&name)
                }
            }
            _ => {
                self.pos += 1;
                Some(0.0)
            }
        }
    }

    fn skip_spaces(&mut self) {
        while let Some(character) = self.peek() {
            if character.is_whitespace() {
                self.pos += 1;
            } else {
                break;
            }
        }
    }

    fn peek(&self) -> Option<char> {
        self.chars.get(self.pos).copied()
    }

    fn arg(&self, args: &[String], index: usize) -> f64 {
        args.get(index)
            .map(|arg| eval_number(self.env, arg))
            .unwrap_or(0.0)
    }

    fn arg_text(&self, args: &[String], index: usize) -> String {
        args.get(index)
            .map(|arg| eval_text(self.env, arg))
            .unwrap_or_default()
    }

    fn eval_name(&self, name: &str) -> Option<f64> {
        match name {
            "Pi" | "pi" => return Some(std::f64::consts::PI),
            "TimeDelta" => return Some(0.0),
            _ => {}
        }
        Some(0.0)
    }

    fn eval_call(&self, name: &str, args: &[String]) -> f64 {
        let game = self.env.game;
        match name {
            "TimeDelta" => return game.last_delta,
            "TimeFromStart" => return game.time,
            "Time" => return game.time,
            "MouseX" => return self.env.mouse[0],
            "MouseY" => return self.env.mouse[1],
            "TouchX" => return self.env.mouse[0],
            "TouchY" => return self.env.mouse[1],
            "Random" => {
                let max = self.arg(args, 0);
                return random() * max.max(1.0);
            }
            "RandomFloatInRange" => {
                let min = self.arg(args, 0);
                let max = self.arg(args, 1);
                return min + random() * (max - min);
            }
            "Variable" | "SceneVariable" => {
                let key = self.arg_text(args, 0);
                return game
                    .get_var("scene", &key)
                    .map(Value::number)
                    .unwrap_or(0.0);
            }
            "GlobalVariable" => {
                let key = self.arg_text(args, 0);
                return game
                    .get_var("global", &key)
                    .map(Value::number)
                    .unwrap_or(0.0);
            }
            "floor" => return self.arg(args, 0).floor(),
            "ceil" => return self.arg(args, 0).ceil(),
            "round" => return self.arg(args, 0).round(),
            "abs" => return self.arg(args, 0).abs(),
            "sqrt" => return self.arg(args, 0).max(0.0).sqrt(),
            "sin" => return self.arg(args, 0).to_radians().sin(),
            "cos" => return self.arg(args, 0).to_radians().cos(),
            "tan" => return self.arg(args, 0).to_radians().tan(),
            "atan2" => return self.arg(args, 0).atan2(self.arg(args, 1)),
            "pow" => return self.arg(args, 0).powf(self.arg(args, 1)),
            "min" => return self.arg(args, 0).min(self.arg(args, 1)),
            "max" => return self.arg(args, 0).max(self.arg(args, 1)),
            "log" => return self.arg(args, 0).max(1e-9).ln(),
            "exp" => return self.arg(args, 0).exp(),
            "mod" => {
                let divisor = self.arg(args, 1);
                return if divisor == 0.0 {
                    0.0
                } else {
                    self.arg(args, 0) % divisor
                };
            }
            _ => {}
        }
        if let Some((object, method)) = name.rsplit_once('.') {
            let Some(index) = picked_index(self.env, object) else {
                return 0.0;
            };
            let instance = &game.instances[index];
            let scale = game.world_scale;
            return match method {
                "X" => instance.gd_x(scale),
                "Y" => instance.gd_y(scale),
                "Z" => instance.gd_z(scale),
                "Angle" => instance.angle(),
                "Width" => instance.size[0] as f64 * instance.scale[0] * scale,
                "Height" => instance.size[1] as f64 * instance.scale[1] * scale,
                "Depth" => instance.size[2] as f64 * instance.scale[2] * scale,
                "ScaleX" => instance.scale[0],
                "ScaleY" => instance.scale[1],
                "ScaleZ" => instance.scale[2],
                "Variable" => {
                    let key = self.arg_text(args, 0);
                    return instance
                        .variables
                        .get(&key)
                        .map(Value::number)
                        .unwrap_or(0.0);
                }
                _ => 0.0,
            };
        }
        0.0
    }
}

/// A random value in 0..1. The game logic does not need a cryptographic one.
fn random() -> f64 {
    use std::time::{SystemTime, UNIX_EPOCH};
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.subsec_nanos())
        .unwrap_or(0);
    (nanos as f64) / 1_000_000_000.0
}
