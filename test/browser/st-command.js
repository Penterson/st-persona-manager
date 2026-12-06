/* What SillyTavern makes of one command line's arguments, ported from 1.19.1 so tests read the
   extension's commands as SillyTavern does: the parser for a top-level command list
   (SlashCommandParser.js: take, testSymbol in both escaping modes, quoted, plain and unnamed
   values) and the steps every string argument then goes through (SlashCommandClosure.js and the
   macro engine's brace step). Method bodies keep SillyTavern's names and order. Not ported:
   closures, lists, comments, running macros, REPLACE_GETVAR. A classic script, so the browser
   mock loads it with a script tag and the unit tests in a vm context. */
(function (root) {
    const STRICT_ESCAPING = 1;

    class ParserError extends Error {}

    class Parser {
        constructor(text, flags) {
            this.text = text;
            this.index = 0;
            this.flags = { [STRICT_ESCAPING]: !!flags?.[STRICT_ESCAPING] };
            this.jumpedEscapeSequence = false;
            this.verifyCommandNames = true;
        }

        get ahead() { return this.text.slice(this.index + 1); }
        get behind() { return this.text.slice(0, this.index); }
        get char() { return this.text[this.index]; }
        get endOfText() {
            return this.index >= this.text.length || (/\s/.test(this.char) && /^\s+$/.test(this.ahead));
        }

        take(length = 1) {
            this.jumpedEscapeSequence = false;
            let content = this.char;
            this.index++;
            if (length > 1) {
                content = this.take(length - 1);
            }
            return content;
        }
        discardWhitespace() {
            while (/\s/.test(this.char)) {
                this.take();
                this.jumpedEscapeSequence = false;
            }
        }
        testSymbol(sequence, offset = 0) {
            if (!this.flags[STRICT_ESCAPING]) return this.testSymbolLooseyGoosey(sequence, offset);
            const escapeOffset = this.jumpedEscapeSequence ? -1 : 0;
            const escapes = this.text.slice(this.index + offset + escapeOffset).replace(/^(\\*).*$/s, '$1').length;
            const test = (sequence instanceof RegExp) ?
                (text) => new RegExp(`^${sequence.source}`).test(text) :
                (text) => text.startsWith(sequence);
            if (test(this.text.slice(this.index + offset + escapeOffset + escapes))) {
                if (escapes == 0) return true;
                if (!this.jumpedEscapeSequence && offset == 0) {
                    this.index++;
                    this.jumpedEscapeSequence = true;
                }
                return false;
            }
        }
        testSymbolLooseyGoosey(sequence, offset = 0) {
            const escapeOffset = this.jumpedEscapeSequence ? -1 : 0;
            const escapes = this.text[this.index + offset + escapeOffset] == '\\' ? 1 : 0;
            const test = (sequence instanceof RegExp) ?
                (text) => new RegExp(`^${sequence.source}`).test(text) :
                (text) => text.startsWith(sequence);
            if (test(this.text.slice(this.index + offset + escapeOffset + escapes))) {
                if (escapes == 0) return true;
                if (!this.jumpedEscapeSequence && offset == 0) {
                    this.index++;
                    this.jumpedEscapeSequence = true;
                }
                return false;
            }
        }

        // The root closure has no {: and :}, so only the end of the text closes it.
        testClosureEnd() {
            return this.index >= this.text.length;
        }
        testCommandEnd() {
            if (this.testClosureEnd()) return true;
            if (this.testSymbol('|') && !this.isInsideMacroBraces()) return true;
            return false;
        }
        isInsideMacroBraces() {
            const textBehind = this.behind;
            let depth = 0;
            for (let i = 0; i < textBehind.length; i++) {
                if (textBehind[i] === '{' && textBehind[i + 1] === '{') {
                    depth++;
                    i++;
                } else if (textBehind[i] === '}' && textBehind[i + 1] === '}') {
                    depth = Math.max(0, depth - 1);
                    i++;
                }
            }
            return depth > 0;
        }

        parseCommandList() {
            const commands = [];
            this.discardWhitespace();
            while (!this.testClosureEnd()) {
                if (!this.testSymbol('/')) throw new ParserError(`Not a command at position ${this.index}`);
                commands.push(this.parseCommand());
                if (this.testSymbol('|')) this.take();
                this.discardWhitespace();
            }
            return commands;
        }
        parseCommand() {
            const cmd = { name: '', named: {}, unnamed: [] };
            this.take(); // discard "/"
            while (!/\s/.test(this.char) && !this.testCommandEnd()) cmd.name += this.take();
            this.discardWhitespace();
            while (this.testNamedArgument()) {
                const [name, value] = this.parseNamedArgument();
                cmd.named[name] = value;
                this.discardWhitespace();
            }
            this.discardWhitespace();
            if (this.testUnnamedArgument()) cmd.unnamed = this.parseUnnamedArgument();
            if (!this.testCommandEnd()) throw new ParserError(`Unexpected end of command at position ${this.index}: "/${cmd.name}"`);
            return cmd;
        }

        testNamedArgument() {
            return /^(\w+)=/.test(`${this.char}${this.ahead}`);
        }
        parseNamedArgument() {
            let key = '';
            while (/\w/.test(this.char)) key += this.take();
            this.take(); // discard "="
            let value;
            if (this.testSymbol('{:')) throw new ParserError('Closures are not ported');
            else if (this.testQuotedValue()) value = this.parseQuotedValue();
            else if (this.testSymbol('[')) throw new ParserError('Lists are not ported');
            else if (this.testValue()) value = this.parseValue();
            return [key, value];
        }

        testUnnamedArgument() {
            return !this.testCommandEnd();
        }
        // The unsplit form: one quoted value and whatever plain text follows it, or plain text.
        parseUnnamedArgument() {
            let value = this.jumpedEscapeSequence ? this.take() : '';
            let isList = false;
            let listValues = [];
            let listQuoted = [];
            if (this.testQuotedValue()) {
                listValues.push(this.parseQuotedValue());
                listQuoted.push(true);
                isList = true;
            }
            while (!this.testCommandEnd()) {
                if (this.testSymbol('{:')) throw new ParserError('Closures are not ported');
                value += this.take();
            }
            if (isList && value.length > 0) {
                listValues.push(value);
                listQuoted.push(false);
            }
            if (isList) {
                if (!listQuoted[0]) listValues[0] = listValues[0].trimStart();
                if (listValues[0].length == 0) { listValues.shift(); listQuoted.shift(); }
                const last = listValues.length - 1;
                if (last >= 0 && !listQuoted[last]) listValues[last] = listValues[last].trimEnd();
                if (last >= 0 && listValues[last].length == 0) { listValues.pop(); listQuoted.pop(); }
                return listValues;
            }
            return [value.trim()];
        }

        testQuotedValue() {
            return this.testSymbol('"');
        }
        testQuotedValueEnd() {
            if (this.endOfText) {
                throw new ParserError(`Unexpected end of quoted value at position ${this.index}`);
            }
            if (!this.flags[STRICT_ESCAPING] && this.testCommandEnd()) {
                throw new ParserError(`Unexpected end of quoted value at position ${this.index}`);
            }
            return this.testSymbol('"') || (!this.flags[STRICT_ESCAPING] && this.testCommandEnd());
        }
        parseQuotedValue() {
            this.take(); // discard opening quote
            let value = '';
            while (!this.testQuotedValueEnd()) value += this.take();
            this.take(); // discard closing quote
            return value;
        }

        testValue() {
            return !this.testSymbol(/\s/);
        }
        testValueEnd() {
            if (this.testSymbol(/\s/)) return true;
            return this.testCommandEnd();
        }
        parseValue() {
            let value = this.jumpedEscapeSequence ? this.take() : '';
            while (!this.testValueEnd()) value += this.take();
            return value;
        }
    }

    // The commands of one line, each { name, named, unnamed } with values as parsed.
    function parse(text, flags) {
        return new Parser(String(text), flags).parseCommandList();
    }

    /* Macro substitution of one parsed string. With the macro engine on, its post-processors run
       in priority order: unescape braces, then the legacy {{trim}}. Macros are not run: a value
       whose braces are escaped has none left to run. */
    function substitute(value, engine) {
        if (!engine) return value;
        return value.replace(/\\([{}])/g, '$1').replace(/(?:\r?\n)*{{trim}}(?:\r?\n)*/gi, '');
    }

    // The closure's own unescape, on every string argument after substitution.
    function unescapeBraces(value) {
        return value.replace(/\\\{/g, '{').replace(/\\\}/g, '}');
    }

    // A named argument as the command receives it.
    function deliver(value, { engine = true } = {}) {
        if (typeof value !== 'string') return value;
        return unescapeBraces(substitute(value, engine));
    }

    // An unsplit unnamed argument as the command receives it: each part substituted, the parts
    // joined, then unescaped once.
    function deliverUnnamed(parts, { engine = true } = {}) {
        return unescapeBraces(parts.map(part => substitute(part, engine)).join(''));
    }

    root.__stCommand = { parse, deliver, deliverUnnamed, ParserError, STRICT_ESCAPING };
})(globalThis);
