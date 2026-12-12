package com.steriolith.scanner.data

import androidx.room.Dao
import androidx.room.Database
import androidx.room.Delete
import androidx.room.Entity
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.PrimaryKey
import androidx.room.Query
import androidx.room.RoomDatabase
import kotlinx.coroutines.flow.Flow

@Entity(tableName = "scan_projects")
data class ScanProjectEntity(
    @PrimaryKey val id: String,
    val title: String,
    val timestamp: Long,
    val baselineMm: Float,
    val vertexCount: Int,
    val folderPath: String
)

@Dao
interface ScanProjectDao {
    @Query("SELECT * FROM scan_projects ORDER BY timestamp DESC")
    fun observeAll(): Flow<List<ScanProjectEntity>>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(project: ScanProjectEntity)

    @Delete
    suspend fun delete(project: ScanProjectEntity)
}

@Database(entities = [ScanProjectEntity::class], version = 1, exportSchema = false)
abstract class SteriolithDatabase : RoomDatabase() {
    abstract fun scanProjectDao(): ScanProjectDao
}
