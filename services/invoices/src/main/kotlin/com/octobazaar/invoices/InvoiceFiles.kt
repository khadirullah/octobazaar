package com.octobazaar.invoices

import java.io.IOException
import java.nio.ByteBuffer
import java.nio.channels.FileChannel
import java.nio.file.Files
import java.nio.file.NoSuchFileException
import java.nio.file.Path
import java.nio.file.StandardCopyOption
import java.nio.file.StandardOpenOption
import java.security.MessageDigest
import java.util.HexFormat

/** A PDF written to the folder: where it is, how big it is and its SHA-256. */
data class StoredFile(val relativePath: String, val sizeBytes: Long, val sha256: String)

fun sha256Hex(bytes: ByteArray): String =
    HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes))

/**
 * The PDF folder, set by INVOICE_DIR. The service never creates the folder
 * itself, only the year and month folders inside it. A missing folder usually
 * means a volume that was not mounted, and writing into the container's own
 * disk instead would lose every PDF on the next restart.
 */
class InvoiceFiles(folder: Path) {
    val root: Path = folder.toAbsolutePath().normalize()

    fun write(relativePath: String, bytes: ByteArray): StoredFile {
        if (!Files.isDirectory(root)) throw IOException("INVOICE_DIR $root does not exist")
        val target = resolve(relativePath)
        Files.createDirectories(target.parent)

        // Write to a temporary name, flush it to disk, then rename it. A reader
        // never sees half a PDF, and a crash leaves only a .tmp file behind.
        val temporary = target.resolveSibling(".${target.fileName}.tmp")
        FileChannel.open(
            temporary,
            StandardOpenOption.CREATE,
            StandardOpenOption.TRUNCATE_EXISTING,
            StandardOpenOption.WRITE,
        ).use { channel ->
            val buffer = ByteBuffer.wrap(bytes)
            while (buffer.hasRemaining()) channel.write(buffer)
            channel.force(true)
        }
        Files.move(temporary, target, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
        return StoredFile(relativePath, bytes.size.toLong(), sha256Hex(bytes))
    }

    /** The file's bytes, or null when the file is gone. */
    fun read(relativePath: String): ByteArray? =
        try {
            Files.readAllBytes(resolve(relativePath))
        } catch (missing: NoSuchFileException) {
            null
        }

    fun deleteQuietly(relativePath: String) {
        try {
            Files.deleteIfExists(resolve(relativePath))
        } catch (ignored: IOException) {
            // Only a file nobody points to stays behind.
        }
    }

    /**
     * Null when the folder exists and takes a new file, otherwise what is wrong.
     * Creating a real file is the only sure test: a read-only volume or a
     * folder owned by another user can look fine from its permissions alone.
     */
    fun problem(): String? {
        if (!Files.isDirectory(root)) return "$root does not exist"
        return try {
            val probe = Files.createTempFile(root, ".ready-", ".tmp")
            Files.delete(probe)
            null
        } catch (problem: IOException) {
            "$root is not writable: ${problem.message}"
        } catch (problem: SecurityException) {
            "$root is not writable: ${problem.message}"
        }
    }

    /** Free space on the volume under the folder, or -1 when the folder cannot be read. */
    fun freeBytes(): Long =
        try {
            Files.getFileStore(root).usableSpace
        } catch (problem: IOException) {
            -1
        }

    /** Keeps every path inside the folder, whatever the database says. */
    private fun resolve(relativePath: String): Path {
        val path = root.resolve(relativePath).normalize()
        if (!path.startsWith(root)) throw IOException("path $relativePath leaves INVOICE_DIR")
        return path
    }
}
