
package com.nova.player

import android.app.Activity
import android.os.Bundle
import android.graphics.Color
import android.view.Gravity
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Button

class MainActivity : Activity() {

    private val backgroundColor = Color.rgb(18, 18, 18)
    private val greenColor = Color.rgb(29, 185, 84)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val layout = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(28, 40, 28, 40)
            setBackgroundColor(backgroundColor)
        }

        val title = TextView(this).apply {
            text = "NOVA"
            textSize = 38f
            setTextColor(greenColor)
            gravity = Gravity.CENTER
        }

        val subtitle = TextView(this).apply {
            text = "MUSIC PLAYER"
            textSize = 14f
            setTextColor(Color.LTGRAY)
            gravity = Gravity.CENTER
        }

        val song = TextView(this).apply {
            text = "Выберите свою музыку"
            textSize = 20f
            setTextColor(Color.WHITE)
            gravity = Gravity.CENTER
            setPadding(0, 60, 0, 30)
        }

        val playButton = Button(this).apply {
            text = "▶  PLAY"
            textSize = 18f
            setTextColor(Color.WHITE)
            setBackgroundColor(Color.rgb(29, 185, 84))
        }

        layout.addView(title)
        layout.addView(subtitle)
        layout.addView(song)
        layout.addView(playButton)

        setContentView(layout)
    }
}
