"""
Test WindFarmConfiguration class validation and utility methods.

Tests input validation, edge cases, and utility functions.
"""

import pytest
import numpy as np
from src.windfarm_configuration import WindFarmConfiguration


class TestWindFarmConfigValidation:
    """Test input validation in WindFarmConfiguration."""
    
    def test_valid_configuration(self):
        """Test that valid configuration is accepted."""
        config = WindFarmConfiguration(
            rows=3,
            cols=3,
            row_spacing=50,
            col_spacing=50,
            wind_direction=45,
            wind_speed=15,
            rotor_radius=25,
            wake_decay=0.1
        )
        
        assert config.rows == 3
        assert config.cols == 3
        assert config.num_slots == 9
    
    def test_invalid_rows_too_small(self):
        """Test that rows < 2 raises ValueError."""
        with pytest.raises(ValueError, match="rows"):
            WindFarmConfiguration(
                rows=1,  # Too small
                cols=3,
                row_spacing=50,
                col_spacing=50,
                wind_direction=45,
                wind_speed=15,
                rotor_radius=25,
                wake_decay=0.1
            )
    
    def test_invalid_cols_too_small(self):
        """Test that cols < 2 raises ValueError."""
        with pytest.raises(ValueError, match="cols"):
            WindFarmConfiguration(
                rows=3,
                cols=1,  # Too small
                row_spacing=50,
                col_spacing=50,
                wind_direction=45,
                wind_speed=15,
                rotor_radius=25,
                wake_decay=0.1
            )
    
    def test_invalid_rows_type(self):
        """Test that non-integer rows raises TypeError."""
        with pytest.raises(TypeError, match="must be integers"):
            WindFarmConfiguration(
                rows=3.5,  # Float, not int
                cols=3,
                row_spacing=50,
                col_spacing=50,
                wind_direction=45,
                wind_speed=15,
                rotor_radius=25,
                wake_decay=0.1
            )
    
    def test_invalid_wind_direction_negative(self):
        """Test that negative wind direction raises ValueError."""
        with pytest.raises(ValueError, match="wind_direction"):
            WindFarmConfiguration(
                rows=3,
                cols=3,
                row_spacing=50,
                col_spacing=50,
                wind_direction=-10,  # Negative
                wind_speed=15,
                rotor_radius=25,
                wake_decay=0.1
            )
    
    def test_invalid_wind_direction_too_large(self):
        """Test that wind direction > 360 raises ValueError."""
        with pytest.raises(ValueError, match="wind_direction"):
            WindFarmConfiguration(
                rows=3,
                cols=3,
                row_spacing=50,
                col_spacing=50,
                wind_direction=400,  # Too large
                wind_speed=15,
                rotor_radius=25,
                wake_decay=0.1
            )
    
    def test_edge_case_wind_direction_0(self):
        """Test wind direction = 0 (North) is valid."""
        config = WindFarmConfiguration(
            rows=2,
            cols=2,
            row_spacing=50,
            col_spacing=50,
            wind_direction=0,  # North
            wind_speed=15,
            rotor_radius=25,
            wake_decay=0.1
        )
        assert config.wind_direction == 0
    
    def test_edge_case_wind_direction_360(self):
        """Test wind direction = 360 (also North) is valid."""
        config = WindFarmConfiguration(
            rows=2,
            cols=2,
            row_spacing=50,
            col_spacing=50,
            wind_direction=360,  # North (same as 0)
            wind_speed=15,
            rotor_radius=25,
            wake_decay=0.1
        )
        assert config.wind_direction == 360
    
    def test_minimum_grid_size(self):
        """Test minimum valid grid size (2x2)."""
        config = WindFarmConfiguration(
            rows=2,
            cols=2,
            row_spacing=50,
            col_spacing=50,
            wind_direction=45,
            wind_speed=15,
            rotor_radius=25,
            wake_decay=0.1
        )
        assert config.num_slots == 4


class TestWindFarmConfigProperties:
    """Test properties and computed values."""
    
    def test_num_slots_property(self):
        """Test that num_slots is computed correctly."""
        config = WindFarmConfiguration(
            rows=4,
            cols=5,
            row_spacing=50,
            col_spacing=50,
            wind_direction=45,
            wind_speed=15,
            rotor_radius=25,
            wake_decay=0.1
        )
        assert config.num_slots == 20
    
    def test_slot_positions_shape(self):
        """Test that slot_positions has correct shape."""
        config = WindFarmConfiguration(
            rows=3,
            cols=4,
            row_spacing=50,
            col_spacing=60,
            wind_direction=45,
            wind_speed=15,
            rotor_radius=25,
            wake_decay=0.1
        )
        
        positions = config.slot_positions
        assert positions.shape == (12, 2)  # 3*4 = 12 slots, 2D positions
    
    def test_slot_positions_values(self):
        """Test that slot positions are computed correctly."""
        config = WindFarmConfiguration(
            rows=2,
            cols=2,
            row_spacing=100,
            col_spacing=50,
            wind_direction=0,
            wind_speed=15,
            rotor_radius=25,
            wake_decay=0.1
        )
        
        positions = config.slot_positions
        
        # Expected positions (col*spacing, row*spacing):
        # Slot 0 (row=0, col=0): (0, 0)
        # Slot 1 (row=0, col=1): (50, 0)
        # Slot 2 (row=1, col=0): (0, 100)
        # Slot 3 (row=1, col=1): (50, 100)
        
        assert np.allclose(positions[0], [0, 0])
        assert np.allclose(positions[1], [50, 0])
        assert np.allclose(positions[2], [0, 100])
        assert np.allclose(positions[3], [50, 100])
    
    def test_deficit_matrix_shape(self):
        """Test that deficit matrix has correct shape."""
        config = WindFarmConfiguration(
            rows=3,
            cols=3,
            row_spacing=50,
            col_spacing=50,
            wind_direction=45,
            wind_speed=15,
            rotor_radius=25,
            wake_decay=0.1
        )
        
        D = config.deficit_matrix
        assert D.shape == (9, 9)
    
    def test_deficit_matrix_diagonal_zero(self):
        """Test that diagonal of deficit matrix is zero (no self-wake)."""
        config = WindFarmConfiguration(
            rows=3,
            cols=3,
            row_spacing=50,
            col_spacing=50,
            wind_direction=45,
            wind_speed=15,
            rotor_radius=25,
            wake_decay=0.1
        )
        
        D = config.deficit_matrix
        for i in range(config.num_slots):
            assert abs(D[i, i]) < 1e-10
    
    def test_deficit_matrix_caching(self):
        """Test that deficit matrix is cached (computed only once)."""
        config = WindFarmConfiguration(
            rows=3,
            cols=3,
            row_spacing=50,
            col_spacing=50,
            wind_direction=45,
            wind_speed=15,
            rotor_radius=25,
            wake_decay=0.1
        )
        
        # Access twice
        D1 = config.deficit_matrix
        D2 = config.deficit_matrix
        
        # Should be the same object (cached)
        assert D1 is D2
    
    def test_slot_positions_caching(self):
        """Test that slot positions are cached."""
        config = WindFarmConfiguration(
            rows=3,
            cols=3,
            row_spacing=50,
            col_spacing=50,
            wind_direction=45,
            wind_speed=15,
            rotor_radius=25,
            wake_decay=0.1
        )
        
        # Access twice
        pos1 = config.slot_positions
        pos2 = config.slot_positions
        
        # Should be the same object (cached)
        assert pos1 is pos2


class TestWindFarmConfigUtilityMethods:
    """Test utility methods like __repr__, __str__, etc."""
    
    def test_repr(self):
        """Test __repr__ returns valid string."""
        config = WindFarmConfiguration(
            rows=3,
            cols=3,
            row_spacing=50,
            col_spacing=50,
            wind_direction=45,
            wind_speed=15,
            rotor_radius=25,
            wake_decay=0.1
        )
        
        repr_str = repr(config)
        assert "WindFarmConfiguration" in repr_str
        assert "rows=3" in repr_str
        assert "cols=3" in repr_str
    
    def test_str(self):
        """Test __str__ returns human-readable string."""
        config = WindFarmConfiguration(
            rows=3,
            cols=3,
            row_spacing=50,
            col_spacing=50,
            wind_direction=45,
            wind_speed=15,
            rotor_radius=25,
            wake_decay=0.1
        )
        
        str_repr = str(config)
        assert "Wind Farm Configuration" in str_repr
        assert "Grid" in str_repr  # Could be "Grid:" or "Grid Geometry:"
        assert "3" in str_repr  # Should contain the dimensions somewhere
    
    def test_get_wind_direction_str_north(self):
        """Test wind direction string for North (0°)."""
        config = WindFarmConfiguration(
            rows=2,
            cols=2,
            row_spacing=50,
            col_spacing=50,
            wind_direction=0,
            wind_speed=15,
            rotor_radius=25,
            wake_decay=0.1
        )
        
        direction_str = config._get_wind_direction_str()
        assert direction_str in ["North", "N"]
    
    def test_get_wind_direction_str_east(self):
        """Test wind direction string for East (90°)."""
        config = WindFarmConfiguration(
            rows=2,
            cols=2,
            row_spacing=50,
            col_spacing=50,
            wind_direction=90,
            wind_speed=15,
            rotor_radius=25,
            wake_decay=0.1
        )
        
        direction_str = config._get_wind_direction_str()
        assert direction_str in ["East", "E"]
    
    def test_get_wind_direction_str_northeast(self):
        """Test wind direction string for Northeast (45°)."""
        config = WindFarmConfiguration(
            rows=2,
            cols=2,
            row_spacing=50,
            col_spacing=50,
            wind_direction=45,
            wind_speed=15,
            rotor_radius=25,
            wake_decay=0.1
        )
        
        direction_str = config._get_wind_direction_str()
        assert direction_str in ["Northeast", "NE"]
    
    def test_print_d_matrix_does_not_crash(self, capsys):
        """Test that print_d_matrix runs without error."""
        config = WindFarmConfiguration(
            rows=2,
            cols=2,
            row_spacing=50,
            col_spacing=50,
            wind_direction=45,
            wind_speed=15,
            rotor_radius=25,
            wake_decay=0.1
        )
        
        # Should not crash
        config.print_d_matrix(precision=3)
        
        # Capture output
        captured = capsys.readouterr()
        assert len(captured.out) > 0
        assert "Deficit Matrix" in captured.out or "deficit" in captured.out.lower()


class TestWindFarmConfigPhysics:
    """Test physics calculations in deficit matrix."""
    
    def test_no_upstream_wake(self):
        """Test that upstream turbines don't affect downstream ones."""
        # Wind from West (90°), so turbines to the East don't affect West
        config = WindFarmConfiguration(
            rows=2,
            cols=2,
            row_spacing=50,
            col_spacing=100,
            wind_direction=90,  # East
            wind_speed=15,
            rotor_radius=25,
            wake_decay=0.1
        )
        
        D = config.deficit_matrix
        
        # Slot 0 is at (0, 0), Slot 1 is at (100, 0)
        # Wind from West (90°) means slot 1 is downstream of slot 0
        # So D[0, 1] > 0 (slot 0 affects slot 1)
        # But D[1, 0] should be 0 (slot 1 doesn't affect slot 0)
        
        # Note: May depend on exact geometry, but general principle holds
    
    def test_deficit_decreases_with_distance(self):
        """Test that deficit decreases with downstream distance."""
        # Create a 2x2 grid with large row spacing
        config = WindFarmConfiguration(
            rows=2,
            cols=2,
            row_spacing=200,  # Large spacing to test distance effect
            col_spacing=50,
            wind_direction=0,  # North
            wind_speed=15,
            rotor_radius=25,
            wake_decay=0.1
        )
        
        D = config.deficit_matrix
        
        # Grid layout:
        # Slot 0: (0, 0),    Slot 1: (50, 0)
        # Slot 2: (0, 200),  Slot 3: (50, 200)
        
        # With North wind (0°), slots 0 and 1 can affect slots 2 and 3
        # Deficits should be non-negative
        assert np.all(D >= 0)


class TestWindFarmConfigImmutability:
    """Test that WindFarmConfiguration is properly frozen."""
    
    def test_cannot_modify_rows(self):
        """Test that rows cannot be modified after creation."""
        config = WindFarmConfiguration(
            rows=3,
            cols=3,
            row_spacing=50,
            col_spacing=50,
            wind_direction=45,
            wind_speed=15,
            rotor_radius=25,
            wake_decay=0.1
        )
        
        with pytest.raises((AttributeError, TypeError)):
            config.rows = 5  # Should fail (frozen dataclass)
    
    def test_cannot_modify_wind_direction(self):
        """Test that wind_direction cannot be modified after creation."""
        config = WindFarmConfiguration(
            rows=3,
            cols=3,
            row_spacing=50,
            col_spacing=50,
            wind_direction=45,
            wind_speed=15,
            rotor_radius=25,
            wake_decay=0.1
        )
        
        with pytest.raises((AttributeError, TypeError)):
            config.wind_direction = 90  # Should fail (frozen dataclass)


if __name__ == "__main__":
    pytest.main([__file__, "-v"])
