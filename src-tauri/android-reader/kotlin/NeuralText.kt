// Brought to u by MidManStudio
//
// Text made ready for the built-in (neural) voice. That model reads digits unreliably (a line with a price once came out
// as "Pay Pay Pay"), so every number is written out in words before it gets there. English only: the voice is asked for
// English. No Android classes: tested on a plain JVM (test/NeuralTest.kt).
package com.midmanstudio.midnote

object NeuralText {
    private val ONES = arrayOf("zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven",
        "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen")
    private val TENS = arrayOf("", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety")
    private val SCALES = arrayOf("", " thousand", " million", " billion", " trillion")

    /** unit, units, small unit, small units */
    private val MONEY = mapOf(
        "$" to arrayOf("dollar", "dollars", "cent", "cents"),
        "£" to arrayOf("pound", "pounds", "penny", "pence"),
        "€" to arrayOf("euro", "euros", "cent", "cents"),
        "₦" to arrayOf("naira", "naira", "kobo", "kobo")
    )
    private val MAGNITUDE = mapOf("k" to "thousand", "m" to "million", "bn" to "billion", "b" to "billion",
        "thousand" to "thousand", "million" to "million", "billion" to "billion", "trillion" to "trillion")

    private const val NUM = "\\d{1,3}(?:,\\d{3})+|\\d+"
    private val money = Regex("([$£€₦])\\s?($NUM)(?:\\.(\\d+))?(?:\\s?(thousand|million|billion|trillion|bn|k|m|b)(?![A-Za-z]))?", RegexOption.IGNORE_CASE)
    private val time = Regex("(?<![\\d:])([01]?\\d|2[0-3]):([0-5]\\d)(?![\\d:])(?:\\s?([AaPp])\\.?[Mm](?![A-Za-z])\\.?)?")
    private val ordinal = Regex("(?<![\\d.])($NUM)(st|nd|rd|th)(?![A-Za-z])", RegexOption.IGNORE_CASE)
    private val number = Regex("(?<![\\d.,])($NUM)(\\.\\d+)?(\\s?%)?")

    fun prepare(text: String): String {
        var s = dropSymbols(text)
        s = money.replace(s) { sayMoney(it) }
        s = time.replace(s) { sayTime(it) }
        s = ordinal.replace(s) { " " + sayOrdinal(it.groupValues[1].replace(",", "")) + " " }
        s = Regex("(?<=\\d)\\s?[-–]\\s?(?=\\d)").replace(s, " to ")
        s = Regex("(^|[\\s(])[-−](?=\\d)").replace(s) { it.groupValues[1] + "minus " }
        s = Regex("(?<=\\d)\\s?\\+\\s?(?=\\d)").replace(s, " plus ")
        s = s.replace("&", " and ").replace("=", " equals ")
        // "A13", "3D", "v2": letters and digits are said apart
        s = Regex("(?<=[A-Za-z])(?=\\d)|(?<=\\d)(?=[A-Za-z])").replace(s, " ")
        s = number.replace(s) { sayNumber(it) }
        // whatever the rules above skipped (the last part of "1.2.3", a digit stuck to a stray comma)
        s = Regex("\\.(?=\\d)").replace(s, " point ")
        s = Regex("\\d+").replace(s) { " " + digits(it.value) + " " }
        return s.replace(Regex("\\s+"), " ").replace(Regex(" (?=[.,!?;:])"), "").trim()
    }

    /** Emoji and other pictures, and the invisible characters that join them. */
    private fun dropSymbols(text: String): String {
        val out = StringBuilder(text.length)
        var i = 0
        while (i < text.length) {
            val c = text.codePointAt(i)
            i += Character.charCount(c)
            val type = Character.getType(c)
            val picture = type == Character.OTHER_SYMBOL.toInt() && c > 0x2100
            val joiner = c == 0x200D || c == 0x20E3 || c in 0xFE00..0xFE0F || c in 0x1F3FB..0x1F3FF
            if (picture || joiner) out.append(' ') else out.appendCodePoint(c)
        }
        return out.toString()
    }

    private fun below1000(n: Int): String {
        val parts = ArrayList<String>()
        if (n >= 100) parts.add(ONES[n / 100] + " hundred")
        val r = n % 100
        if (r >= 20) parts.add(TENS[r / 10] + if (r % 10 != 0) " " + ONES[r % 10] else "")
        else if (r > 0 || n == 0) parts.add(ONES[r])
        return parts.joinToString(" ")
    }

    fun cardinal(n: Long): String {
        if (n == 0L) return "zero"
        var rest = n
        var scale = 0
        val parts = ArrayList<String>()
        while (rest > 0) {
            val group = (rest % 1000).toInt()
            if (group > 0) parts.add(0, below1000(group) + SCALES[scale])
            rest /= 1000
            scale++
        }
        return parts.joinToString(" ")
    }

    fun digits(s: String): String = s.filter { it.isDigit() }.map { ONES[it - '0'] }.joinToString(" ")

    /** A plain run of digits as a person would say it: a phone number or code digit by digit, the rest as a quantity. */
    private fun whole(s: String): String {
        val plain = s.replace(",", "")
        val spelled = !s.contains(',') && (plain.length >= 7 || (plain.length > 1 && plain[0] == '0'))
        if (spelled || plain.length > 15) return digits(plain)
        return cardinal(plain.toLong())
    }

    private fun year(n: Int): String {
        val high = n / 100
        val low = n % 100
        if (n in 2000..2009) return cardinal(n.toLong())
        return when {
            low == 0 -> below1000(high) + " hundred"
            low < 10 -> below1000(high) + " oh " + ONES[low]
            else -> below1000(high) + " " + below1000(low)
        }
    }

    private fun sayNumber(m: MatchResult): String {
        val raw = m.groupValues[1]
        val fraction = m.groupValues[2]
        val percent = m.groupValues[3].isNotEmpty()
        val asYear = fraction.isEmpty() && !percent && raw.length == 4 && raw.toInt() in 1100..2099
        var said = if (asYear) year(raw.toInt()) else whole(raw)
        if (fraction.isNotEmpty()) said += " point " + digits(fraction)
        if (percent) said += " percent"
        return " $said "
    }

    private fun sayMoney(m: MatchResult): String {
        val unit = MONEY[m.groupValues[1]] ?: return m.value
        val amount = m.groupValues[2].replace(",", "")
        val fraction = m.groupValues[3]
        val size = MAGNITUDE[m.groupValues[4].lowercase()]
        if (amount.length > 15) return " ${digits(amount)} ${unit[1]} "
        val n = amount.toLong()
        if (size != null) {
            val point = if (fraction.isEmpty()) "" else " point " + digits(fraction)
            return " ${cardinal(n)}$point $size ${unit[1]} "
        }
        val small = if (fraction.length in 1..2) fraction.padEnd(2, '0').toLong() else null
        if (fraction.isNotEmpty() && small == null) return " ${cardinal(n)} point ${digits(fraction)} ${unit[1]} "
        val main = "${cardinal(n)} ${if (n == 1L) unit[0] else unit[1]}"
        if (small == null || small == 0L) return " $main "
        val rest = "${cardinal(small)} ${if (small == 1L) unit[2] else unit[3]}"
        return if (n == 0L) " $rest " else " $main $rest "
    }

    private fun sayTime(m: MatchResult): String {
        val hour = m.groupValues[1].toInt()
        val minute = m.groupValues[2].toInt()
        val half = m.groupValues[3].lowercase()
        val minutes = when {
            minute == 0 -> if (half.isEmpty()) (if (hour > 12) "hundred" else "o'clock") else ""
            minute < 10 -> "oh " + ONES[minute]
            else -> below1000(minute)
        }
        val tail = if (half.isEmpty()) "" else " $half m"
        return " " + listOf(cardinal(hour.toLong()), minutes).filter { it.isNotEmpty() }.joinToString(" ") + tail + " "
    }

    private fun sayOrdinal(s: String): String {
        if (s.length > 15) return digits(s)
        val words = cardinal(s.toLong()).split(" ").toMutableList()
        val last = words.removeAt(words.size - 1)
        val irregular = mapOf("one" to "first", "two" to "second", "three" to "third", "five" to "fifth",
            "eight" to "eighth", "nine" to "ninth", "twelve" to "twelfth")
        words.add(irregular[last] ?: if (last.endsWith("y")) last.dropLast(1) + "ieth" else last + "th")
        return words.joinToString(" ")
    }
}
