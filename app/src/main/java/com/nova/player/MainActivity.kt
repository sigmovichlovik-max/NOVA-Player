package com.nova.player

import android.app.Activity
import android.os.Bundle
import android.content.Intent
import android.media.MediaPlayer
import android.net.Uri
import android.graphics.Color
import android.view.Gravity
import android.widget.*
import android.provider.OpenableColumns

class MainActivity : Activity() {

    private var player: MediaPlayer? = null
    private var isReady = false

    private lateinit var song: TextView
    private lateinit var status: TextView
    private lateinit var playButton: Button
    private lateinit var seekBar: SeekBar

    private val handler = android.os.Handler(
        android.os.Looper.getMainLooper()
    )
    
    private fun dp(value: Int): Int {
        return (value * resources.displayMetrics.density).toInt()
    }
        private val progressTask = object : Runnable {
        override fun run() {
            if (isReady) {
                seekBar.progress = player?.currentPosition ?: 0
                handler.postDelayed(this, 500)
            }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val layout = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(dp(20), dp(30), dp(20), dp(30))
            setBackgroundColor(Color.rgb(18, 18, 18))
        }

        fun addText(value: String, size: Float, color: Int): TextView {
            val view = TextView(this).apply {
                text = value
                textSize = size
                setTextColor(color)
                gravity = Gravity.CENTER
            }
            layout.addView(view)
            return view
        }

        addText("NOVA", 42f, Color.rgb(29, 185, 84))
        addText("MUSIC PLAYER", 16f, Color.LTGRAY)

        song = addText("Выберите свою музыку", 20f, Color.WHITE)
        status = addText("Плеер готов", 14f, Color.LTGRAY)

        val chooseButton = Button(this).apply {
            text = "ВЫБРАТЬ МУЗЫКУ"
            setOnClickListener {
                val intent = Intent(Intent.ACTION_OPEN_DOCUMENT)
                intent.type = "audio/*"
                intent.addCategory(Intent.CATEGORY_OPENABLE)
                startActivityForResult(intent, 100)
            }
        }
        layout.addView(chooseButton)

        seekBar = SeekBar(this)
        layout.addView(seekBar)

        seekBar.setOnSeekBarChangeListener(
            object : SeekBar.OnSeekBarChangeListener {
                override fun onProgressChanged(
                    bar: SeekBar, value: Int, user: Boolean
                ) {
                    if (user && isReady) player?.seekTo(value)
                }

                override fun onStartTrackingTouch(bar: SeekBar) {}
                override fun onStopTrackingTouch(bar: SeekBar) {}
            }
        )

        playButton = Button(this).apply {
            text = "▶ PLAY"
            setOnClickListener { togglePlay() }
        }
        layout.addView(playButton)

        setContentView(layout)
    }
        @Deprecated("Old activity result API")
    override fun onActivityResult(
        requestCode: Int,
        resultCode: Int,
        data: Intent?
    ) {
        super.onActivityResult(requestCode, resultCode, data)

        if (requestCode == 100 && resultCode == RESULT_OK) {
            data?.data?.let { loadSong(it) }
        }
    }

    private fun loadSong(uri: Uri) {
        try {
            isReady = false
            handler.removeCallbacks(progressTask)
            player?.release()

            song.text = "Загружаю музыку..."
            status.text = "Подождите"

            val mp = MediaPlayer()
            player = mp
            mp.setDataSource(this, uri)

            mp.setOnPreparedListener {
                isReady = true
                seekBar.max = it.duration.coerceAtLeast(1)
                song.text = getFileName(uri)
                status.text = "Сейчас играет"
                playButton.text = "Ⅱ PAUSE"
                it.start()
                handler.post(progressTask)
            }

            mp.setOnCompletionListener {
                playButton.text = "▶ PLAY"
                status.text = "Песня завершена"
                seekBar.progress = 0
            }

            mp.setOnErrorListener { _, _, _ ->
                isReady = false
                status.text = "Ошибка воспроизведения"
                playButton.text = "▶ PLAY"
                true
            }

            mp.prepareAsync()

        } catch (e: Exception) {
            isReady = false
            status.text = "Не удалось открыть файл"
            playButton.text = "▶ PLAY"
        }
    }

    private fun getFileName(uri: Uri): String {
        var name = "Выбранная музыка"

        contentResolver.query(
            uri, null, null, null, null
        )?.use { cursor ->
            if (cursor.moveToFirst()) {
                val index = cursor.getColumnIndex(
                    OpenableColumns.DISPLAY_NAME
                )
                if (index >= 0) name = cursor.getString(index)
            }
        }

        return name
    }

    private fun togglePlay() {
        val mp = player

        if (!isReady || mp == null) {
            status.text = "Сначала выберите музыку"
            return
        }

        if (mp.isPlaying) {
            mp.pause()
            playButton.text = "▶ PLAY"
            status.text = "Пауза"
        } else {
            mp.start()
            playButton.text = "Ⅱ PAUSE"
            status.text = "Сейчас играет"
            handler.post(progressTask)
        }
    }

    override fun onDestroy() {
        handler.removeCallbacks(progressTask)
        player?.release()
        player = null
        super.onDestroy()
    }
}
